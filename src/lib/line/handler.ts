import type { webhook } from '@line/bot-sdk'
import {
  deletedText,
  entrySavedText,
  GroupLike,
  groupLink,
  groupSummaryText,
  helpText,
  personalSummaryText,
  recentText,
  where,
} from './format'
import { Command, ParsedEntry, parseMessage } from './parse'
import type { LineStore, Source, Target } from './store'

export interface LineClientLike {
  replyText(replyToken: string, text: string): Promise<void>
  /** Profile / group member profile / room member profile; fallback "ไม่ทราบชื่อ". */
  getDisplayName(src: Source): Promise<string>
}

export type HandlerDeps = {
  store: LineStore
  client: LineClientLike
  baseUrl: string
  now: () => Date
}

const NO_SENDER = 'ระบุผู้ส่งไม่ได้'
const GROUP_ONLY = 'ใช้ได้ในแชตกลุ่มเท่านั้น'

type Ctx = {
  deps: HandlerDeps
  src: Source
  reply: (text: string) => Promise<void>
  senderName: () => Promise<string>
}

function toSource(s: webhook.Source | undefined): Source | null {
  if (!s) return null
  switch (s.type) {
    case 'user':
      return s.userId
        ? { chatType: 'user', chatId: s.userId, userId: s.userId }
        : null
    case 'group':
      return { chatType: 'group', chatId: s.groupId, userId: s.userId }
    case 'room':
      return { chatType: 'room', chatId: s.roomId, userId: s.userId }
    default:
      return null
  }
}

function makeCtx(
  deps: HandlerDeps,
  src: Source,
  replyToken: string | undefined,
): Ctx {
  let name: Promise<string> | undefined
  return {
    deps,
    src,
    async reply(text) {
      // Never send an empty message (LINE rejects it).
      if (!replyToken || !text.trim()) return
      await deps.client.replyText(replyToken, text)
    },
    senderName() {
      name ??= deps.client.getDisplayName(src)
      return name
    },
  }
}

async function resolveTarget(ctx: Ctx): Promise<Target> {
  // Only a 1:1 chat creates a group with its owner as a participant.
  const ownerName =
    ctx.src.chatType === 'user' ? await ctx.senderName() : undefined
  return ctx.deps.store.resolveTarget(ctx.src, ownerName)
}

export async function handleEvent(
  event: webhook.Event,
  deps: HandlerDeps,
): Promise<void> {
  if (event.type === 'follow' || event.type === 'join') {
    const src = toSource(event.source)
    if (!src) return
    await makeCtx(deps, src, event.replyToken).reply(helpText(src.chatType))
    return
  }
  if (event.type !== 'message' || event.message.type !== 'text') return
  const src = toSource(event.source)
  if (!src) return
  const ctx = makeCtx(deps, src, event.replyToken)
  const message = event.message
  const parsed = parseMessage(message.text, src.chatType)

  switch (parsed.type) {
    case 'ignore':
      return
    case 'unknown':
      if (src.chatType === 'user') {
        await ctx.reply(`ไม่เข้าใจข้อความ\n\n${helpText('user')}`)
      }
      return
    case 'command':
      await handleCommand(ctx, parsed.command)
      return
    case 'entries':
      await handleEntries(
        ctx,
        parsed.entries,
        parsed.invalidLines,
        message,
        event.webhookEventId,
      )
      return
  }
}

async function handleEntries(
  ctx: Ctx,
  entries: ParsedEntry[],
  invalidLines: string[],
  message: webhook.TextMessageContent,
  webhookEventId: string,
): Promise<void> {
  const { store } = ctx.deps
  const { src } = ctx

  if (entries.length === 0) {
    // Groups: stay quiet about "-----", "+1", bullet lists... unless a line
    // looks like an attempted "title amount" (has both a letter and a digit).
    if (src.chatType !== 'user' && !invalidLines.some(looksLikeEntry)) return
    await ctx.reply(
      entrySavedText({ group: dummyGroup, entries: [], invalidLines }),
    )
    return
  }

  const userId = src.userId
  if (!userId) {
    await ctx.reply(NO_SENDER)
    return
  }

  // Resolved once: the same group is written to, split over and named.
  const target = await resolveTarget(ctx)
  const groupId = target.group.id
  // PERSONAL: every entry is the owner's alone; tags are ignored.
  const personal = target.group.mode === 'PERSONAL'

  // Resolve every tag before writing anything: one unknown name saves nothing.
  const names = personal
    ? []
    : [...new Set(entries.flatMap((e) => e.mentionNames))]
  const mentionees = (message.mention?.mentionees ?? []).flatMap((m) =>
    m.type === 'user' && !m.isSelf && m.userId
      ? [
          {
            userId: m.userId,
            name: message.text.slice(m.index + 1, m.index + m.length).trim(),
          },
        ]
      : [],
  )
  const byLineUser = new Map<string, string>() // name → LINE userId
  const byParticipant = new Map<string, string>() // name → participant id
  const missing: string[] = []
  const ambiguous: string[] = []
  for (const name of names) {
    const m = mentionees.find((x) => x.name === name)
    if (m) {
      byLineUser.set(name, m.userId)
      continue
    }
    const found = await store.findParticipantsByName(groupId, name)
    if (found.length === 1) byParticipant.set(name, found[0].id)
    else if (found.length === 0) missing.push(name)
    else ambiguous.push(name)
  }
  const at = (list: string[]) => list.map((n) => `@${n}`).join(' ')
  if (missing.length > 0) {
    await ctx.reply(`ไม่พบ ${at(missing)}`)
    return
  }
  if (ambiguous.length > 0) {
    await ctx.reply(`ชื่อ ${at(ambiguous)} ซ้ำ กรุณาแท็กผ่าน LINE`)
    return
  }

  const payer = await store.ensureParticipant(
    groupId,
    userId,
    await ctx.senderName(),
  )
  // Tagged people are created if missing but never (re)activated: they are
  // only in the split of the line that tags them.
  for (const [name, lineUserId] of byLineUser) {
    const displayName = await ctx.deps.client.getDisplayName({
      chatType: src.chatType,
      chatId: src.chatId,
      userId: lineUserId,
    })
    const p = await store.ensureParticipant(groupId, lineUserId, displayName, {
      activate: false,
    })
    byParticipant.set(name, p.id)
  }
  // The sender (re)activated above joins the target's active set.
  const activeIds = [
    ...new Set([
      ...target.group.participants.filter((p) => p.active).map((p) => p.id),
      payer.id,
    ]),
  ]
  const saved: {
    kind: ParsedEntry['kind']
    title: string
    amountMinor: number
    splitCount: number
  }[] = []
  for (const [i, e] of entries.entries()) {
    let split: string[]
    if (personal) {
      split = [payer.id]
    } else if (e.mentionNames.length > 0 || e.mentionSelf) {
      const ids = e.mentionNames.map((n) => byParticipant.get(n)!)
      if (e.mentionSelf) ids.push(payer.id)
      split = [...new Set(ids)]
    } else {
      split = activeIds
    }
    // Dedupe per line so a redelivery after a partial failure saves only
    // the missing lines; the trailing '/' keeps '/1/' from matching '/10/'.
    const lineEventId = `${webhookEventId}/${i}/`
    if (!(await store.hasEventBeenRecorded(groupId, lineEventId))) {
      await store.createEntry({
        groupId,
        payerId: payer.id,
        splitAmongIds: split,
        kind: e.kind,
        title: e.title,
        amountMinor: e.amountMinor,
        webhookEventId: lineEventId,
        now: ctx.deps.now(),
      })
    }
    // The reply confirms every valid line, already-saved ones included.
    saved.push({
      kind: e.kind,
      title: e.title,
      amountMinor: e.amountMinor,
      splitCount: split.length,
    })
  }

  await ctx.reply(
    entrySavedText({ group: target.group, entries: saved, invalidLines }),
  )
}

const looksLikeEntry = (line: string) =>
  /[0-9๐-๙]/.test(line) && /\p{L}/u.test(line)

// entrySavedText only reads the group for saved entries.
const dummyGroup: GroupLike = {
  id: '',
  name: '',
  mode: 'SHARED',
  participants: [],
}

async function handleCommand(ctx: Ctx, command: Command): Promise<void> {
  const { store, baseUrl, now } = ctx.deps
  const { src } = ctx
  const isUser = src.chatType === 'user'

  switch (command.type) {
    case 'help':
      await ctx.reply(helpText(src.chatType))
      return

    case 'summary': {
      const target = await resolveTarget(ctx)
      const expenses = await store.listExpenses(target.group.id)
      const link = groupLink(baseUrl, target.group.id)
      await ctx.reply(
        isUser
          ? personalSummaryText(expenses, now(), command.period, link)
          : groupSummaryText(target.group, expenses, link),
      )
      return
    }

    case 'recent': {
      const target = await resolveTarget(ctx)
      await ctx.reply(recentText(await store.listExpenses(target.group.id)))
      return
    }

    case 'link': {
      // In a group chat the target is never the PERSONAL group.
      const target = await resolveTarget(ctx)
      await ctx.reply(`🔗 ${groupLink(baseUrl, target.group.id)}`)
      return
    }

    case 'deleteLast': {
      if (!src.userId) {
        await ctx.reply(NO_SENDER)
        return
      }
      const target = await resolveTarget(ctx)
      const me = await store.ensureParticipant(
        target.group.id,
        src.userId,
        await ctx.senderName(),
      )
      const deleted = await store.deleteLastOwnEntry(target.group.id, me.id)
      await ctx.reply(
        deleted
          ? deletedText(deleted.title, deleted.amountMinor)
          : 'ยังไม่มีรายการของคุณ',
      )
      return
    }
  }

  // Group-only commands.
  if (isUser) {
    await ctx.reply(GROUP_ONLY)
    return
  }

  switch (command.type) {
    case 'tripStart': {
      const nameLength = command.name.length
      if (nameLength < 2 || nameLength > 50) {
        await ctx.reply('ชื่อทริปต้องยาว 2–50 ตัวอักษร')
        return
      }
      const target = await resolveTarget(ctx) // ensures the LineChat row
      const trip = await store.startTrip(target.chatId, command.name)
      if (trip === 'already-active') {
        const open = target.isTrip ? `ทริป${target.group.name}` : 'ทริป'
        await ctx.reply(`มี${open}เปิดอยู่แล้ว พิมพ์ /จบทริป ก่อนเริ่มทริปใหม่`)
        return
      }
      if (src.userId) {
        await store.ensureParticipant(
          trip.id,
          src.userId,
          await ctx.senderName(),
        )
      }
      await ctx.reply(
        `🧳 เปิดทริป${trip.name}แล้ว\nรายการใหม่จะบันทึกลงทริปนี้ จนกว่าจะพิมพ์ /จบทริป\nคนที่ร่วมทริปพิมพ์ /เข้าร่วม`,
      )
      return
    }

    case 'tripEnd': {
      const trip = await store.endTrip(src.chatId)
      if (trip === 'none-active') {
        await ctx.reply('ไม่มีทริปที่เปิดอยู่')
        return
      }
      const expenses = await store.listExpenses(trip.id)
      await ctx.reply(
        `🏁 จบทริป${trip.name}แล้ว รายการใหม่จะกลับไปลงกลุ่ม\n\n` +
          groupSummaryText(trip, expenses, groupLink(baseUrl, trip.id)),
      )
      return
    }

    case 'join': {
      if (!src.userId) {
        await ctx.reply(NO_SENDER)
        return
      }
      const target = await resolveTarget(ctx)
      const p = await store.ensureParticipant(
        target.group.id,
        src.userId,
        await ctx.senderName(),
      )
      await ctx.reply(`✅ ${p.name} เข้าร่วม${where(target.group)}แล้ว`)
      return
    }

    case 'leave': {
      if (!src.userId) {
        await ctx.reply(NO_SENDER)
        return
      }
      const target = await resolveTarget(ctx)
      const ok = await store.setParticipantActive(
        target.group.id,
        src.userId,
        false,
      )
      await ctx.reply(
        ok
          ? `👋 ออกจาก${where(target.group)}แล้ว (ประวัติยังอยู่ แต่จะไม่ถูกหารรายการใหม่)`
          : 'คุณยังไม่ได้เข้าร่วม',
      )
      return
    }
  }
}
