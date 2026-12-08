import { createExpense, deleteExpense, getGroupExpenses } from '../api'
import { prisma } from '../prisma'
import { randomId } from '../random'
import { ExpenseFormValues } from '../schemas'
import { bangkokToday, GroupLike } from './format'
import { ChatType, EntryKind, guessCategoryId } from './parse'

type Expense = NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>[number]

export type Source = { chatType: ChatType; chatId: string; userId?: string } // chatId = userId | groupId | roomId
export type Target = { chatId: string; group: GroupLike; isTrip: boolean }

export interface LineStore {
  resolveTarget(src: Source, ownerName?: string): Promise<Target>
  ensureParticipant(
    groupId: string,
    lineUserId: string,
    name: string,
  ): Promise<{ id: string; name: string }>
  findParticipantByName(
    groupId: string,
    name: string,
  ): Promise<{ id: string } | null>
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

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: string } | null)?.code === 'P2002'
}

async function findGroup(id: string): Promise<GroupLike | null> {
  const g = await prisma.group.findUnique({
    where: { id },
    include: { participants: true },
  })
  return g ? toGroupLike(g as GroupRow) : null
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
          name: x.name,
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

  async ensureParticipant(groupId, lineUserId, name) {
    const p = await prisma.participant.upsert({
      where: { groupId_lineUserId: { groupId, lineUserId } },
      create: { id: randomId(), groupId, lineUserId, name, active: true },
      update: { active: true },
    })
    return { id: p.id, name: p.name }
  },

  async findParticipantByName(groupId, name) {
    const p = await prisma.participant.findFirst({
      where: { groupId, name },
      select: { id: true },
    })
    return p ? { id: p.id } : null
  },

  async hasEventBeenRecorded(groupId, webhookEventId) {
    const found = await prisma.expense.findFirst({
      where: { groupId, notes: { startsWith: `line:${webhookEventId}` } },
      select: { id: true },
    })
    return !!found
  },

  async createEntry(p) {
    const values = {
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
    } as ExpenseFormValues
    await createExpense(values, p.groupId, p.payerId)
  },

  async deleteLastOwnEntry(groupId, participantId) {
    const last = await prisma.expense.findFirst({
      where: { groupId, paidById: participantId },
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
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
    const trip = await findGroup(chat.activeTripId)
    if (!trip) {
      await prisma.lineChat.update({
        where: { id: chat.id },
        data: { activeTripId: null },
      })
      return 'none-active'
    }
    await prisma.group.update({
      where: { id: trip.id },
      data: { status: 'CLOSED' },
    })
    await prisma.lineChat.update({
      where: { id: chat.id },
      data: { activeTripId: null },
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
