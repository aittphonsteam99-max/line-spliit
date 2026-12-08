import { createExpense, deleteExpense, getGroupExpenses } from '@/lib/api'
import { bangkokToday, GroupLike } from '@/lib/line/format'
import { ChatType, EntryKind, guessCategoryId } from '@/lib/line/parse'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { ExpenseFormInput, expenseFormSchema } from '@/lib/schemas'

type Expense = NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>[number]

export type Source = { chatType: ChatType; chatId: string; userId?: string } // chatId = userId | groupId | roomId
export type Target = { chatId: string; group: GroupLike; isTrip: boolean }

export interface LineStore {
  resolveTarget(src: Source, ownerName?: string): Promise<Target>
  /**
   * Creates the participant (active) if missing. With `activate` (default
   * true) an existing inactive participant is re-activated; with false it is
   * left as is.
   */
  ensureParticipant(
    groupId: string,
    lineUserId: string,
    name: string,
    opts?: { activate?: boolean },
  ): Promise<{ id: string; name: string }>
  findParticipantsByName(
    groupId: string,
    name: string,
  ): Promise<{ id: string }[]>
  hasEventBeenRecorded(
    groupId: string,
    webhookEventId: string,
  ): Promise<boolean>
  createEntry(p: {
    groupId: string
    payerId: string
    splitAmongIds: string[]
    kind: EntryKind
    title: string
    amountMinor: number
    webhookEventId: string
    now: Date
  }): Promise<void>
  deleteLastOwnEntry(
    groupId: string,
    participantId: string,
  ): Promise<{ title: string; amountMinor: number } | null>
  listExpenses(groupId: string): Promise<Expense[]>
  startTrip(chatId: string, name: string): Promise<GroupLike | 'already-active'>
  endTrip(chatId: string): Promise<GroupLike | 'none-active'>
  setParticipantActive(
    groupId: string,
    lineUserId: string,
    active: boolean,
  ): Promise<boolean>
}

type GroupRow = {
  id: string
  name: string
  mode: GroupLike['mode']
  participants: { id: string; name: string; active: boolean }[]
  deleteAt?: Date | null
}

function toGroupLike(g: GroupRow): GroupLike {
  return {
    id: g.id,
    name: g.name,
    mode: g.mode,
    participants: g.participants.map(({ id, name, active }) => ({
      id,
      name,
      active,
    })),
  }
}

/** Spliit participant names are 2-50 chars: truncate, then pad with "_". */
export function fitParticipantName(name: string): string {
  let out = ''
  for (const ch of name) {
    if (out.length + ch.length > 50) break
    out += ch
  }
  return out.padEnd(2, '_')
}

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: string } | null)?.code === 'P2002'
}

async function findGroup(id: string): Promise<GroupLike | null> {
  const g = await prisma.group.findUnique({
    where: { id },
    include: { participants: true },
  })
  // A group scheduled for deletion is treated like a deleted one.
  if (!g || g.deleteAt) return null
  return toGroupLike(g as GroupRow)
}

async function createLineGroup(p: {
  name: string
  mode: GroupLike['mode']
  lineChatId: string
  participants?: { name: string; lineUserId: string }[]
}): Promise<GroupLike> {
  const g = await prisma.group.create({
    data: {
      id: randomId(),
      name: p.name,
      currency: '฿',
      currencyCode: 'THB',
      mode: p.mode,
      lineChatId: p.lineChatId,
      participants: {
        create: (p.participants ?? []).map((x) => ({
          id: randomId(),
          name: fitParticipantName(x.name),
          lineUserId: x.lineUserId,
        })),
      },
    },
    include: { participants: true },
  })
  return toGroupLike(g as GroupRow)
}

async function getOrCreateChat(chatId: string, type: ChatType) {
  const existing = await prisma.lineChat.findUnique({ where: { id: chatId } })
  if (existing) return existing
  try {
    return await prisma.lineChat.create({ data: { id: chatId, type } })
  } catch (e) {
    if (!isUniqueViolation(e)) throw e
    const again = await prisma.lineChat.findUnique({ where: { id: chatId } })
    if (!again) throw e
    return again
  }
}

async function resolveTarget(src: Source, ownerName?: string): Promise<Target> {
  const chat = await getOrCreateChat(src.chatId, src.chatType)

  if (chat.activeTripId) {
    const trip = await findGroup(chat.activeTripId)
    if (trip) return { chatId: chat.id, group: trip, isTrip: true }
    // Dangling: the trip group was deleted.
    await prisma.lineChat.updateMany({
      where: { id: chat.id, activeTripId: chat.activeTripId },
      data: { activeTripId: null },
    })
  }

  if (chat.homeGroupId) {
    const home = await findGroup(chat.homeGroupId)
    if (home) return { chatId: chat.id, group: home, isTrip: false }
  }

  const personal = src.chatType === 'user'
  const created = await createLineGroup({
    name: personal ? 'ส่วนตัว' : 'กลุ่ม',
    mode: personal ? 'PERSONAL' : 'SHARED',
    lineChatId: chat.id,
    participants: personal
      ? [{ name: ownerName ?? 'ฉัน', lineUserId: src.userId ?? src.chatId }]
      : [],
  })
  // Only claim the slot if nobody else did meanwhile.
  const claimed = await prisma.lineChat.updateMany({
    where: { id: chat.id, homeGroupId: chat.homeGroupId },
    data: { homeGroupId: created.id },
  })
  if (claimed.count === 0) {
    await prisma.group.delete({ where: { id: created.id } })
    const fresh = await prisma.lineChat.findUnique({ where: { id: chat.id } })
    const winner = fresh?.homeGroupId
      ? await findGroup(fresh.homeGroupId)
      : null
    if (winner) return { chatId: chat.id, group: winner, isTrip: false }
    throw new Error(`Could not resolve home group for chat ${chat.id}`)
  }
  return { chatId: chat.id, group: created, isTrip: false }
}

export const prismaLineStore: LineStore = {
  resolveTarget,

  async ensureParticipant(groupId, lineUserId, name, opts) {
    const activate = opts?.activate ?? true
    const p = await prisma.participant.upsert({
      where: { groupId_lineUserId: { groupId, lineUserId } },
      create: {
        id: randomId(),
        groupId,
        lineUserId,
        name: fitParticipantName(name),
        active: true,
      },
      update: activate ? { active: true } : {},
    })
    return { id: p.id, name: p.name }
  },

  findParticipantsByName(groupId, name) {
    return prisma.participant.findMany({
      where: { groupId, name },
      select: { id: true },
    })
  },

  async hasEventBeenRecorded(groupId, webhookEventId) {
    const found = await prisma.expense.findFirst({
      where: { groupId, notes: { startsWith: `line:${webhookEventId}` } },
      select: { id: true },
    })
    return !!found
  },

  async createEntry(p) {
    const input = {
      expenseDate: bangkokToday(p.now),
      title: p.title,
      category: guessCategoryId(p.title, p.kind),
      amount: p.kind === 'INCOME' ? -p.amountMinor : p.amountMinor,
      paidBy: p.payerId,
      // Same as the web form: EVENLY stores 100 per participant.
      paidFor: p.splitAmongIds.map((id) => ({ participant: id, shares: 100 })),
      splitMode: 'EVENLY',
      saveDefaultSplittingOptions: false,
      isReimbursement: false,
      recurrenceRule: 'NONE',
      documents: [],
      notes: `line:${p.webhookEventId}`,
      kind: p.kind,
    } satisfies ExpenseFormInput
    // Same validation as the web form (title 2-200, amount cap, paidFor...).
    const values = expenseFormSchema.parse(input)
    await createExpense(values, p.groupId, p.payerId)
  },

  async deleteLastOwnEntry(groupId, participantId) {
    // Undo the newest entry typed in LINE (notes "line:<eventId>/<i>/").
    const last = await prisma.expense.findFirst({
      where: {
        groupId,
        paidById: participantId,
        isReimbursement: false,
        notes: { startsWith: 'line:' },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, amount: true },
    })
    if (!last) return null
    await deleteExpense(groupId, last.id, participantId)
    return { title: last.title, amountMinor: Math.abs(last.amount) }
  },

  listExpenses(groupId) {
    return getGroupExpenses(groupId)
  },

  async startTrip(chatId, name) {
    const chat = await prisma.lineChat.findUnique({ where: { id: chatId } })
    if (!chat) throw new Error(`Unknown LINE chat ${chatId}`)
    if (chat.activeTripId && (await findGroup(chat.activeTripId))) {
      return 'already-active'
    }
    const trip = await createLineGroup({
      name,
      mode: 'TRIP',
      lineChatId: chat.id,
    })
    const claimed = await prisma.lineChat.updateMany({
      where: { id: chat.id, activeTripId: chat.activeTripId },
      data: { activeTripId: trip.id },
    })
    if (claimed.count === 0) {
      await prisma.group.delete({ where: { id: trip.id } })
      return 'already-active'
    }
    return trip
  },

  async endTrip(chatId) {
    const chat = await prisma.lineChat.findUnique({ where: { id: chatId } })
    if (!chat?.activeTripId) return 'none-active'
    const tripId = chat.activeTripId
    const trip = await findGroup(tripId)
    // Clear the slot only if it still points at this trip (CAS).
    const cleared = await prisma.lineChat.updateMany({
      where: { id: chat.id, activeTripId: tripId },
      data: { activeTripId: null },
    })
    if (!trip || cleared.count === 0) return 'none-active'
    await prisma.group.update({
      where: { id: trip.id },
      data: { status: 'CLOSED' },
    })
    return trip
  },

  async setParticipantActive(groupId, lineUserId, active) {
    const r = await prisma.participant.updateMany({
      where: { groupId, lineUserId },
      data: { active },
    })
    return r.count > 0
  },
}
