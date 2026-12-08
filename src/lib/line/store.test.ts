import { createExpense, deleteExpense, getGroupExpenses } from '@/lib/api'
import { prismaLineStore as store } from '@/lib/line/store'
import { prisma } from '@/lib/prisma'

jest.mock('@/lib/prisma', () => ({
  prisma: {
    lineChat: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    group: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    participant: {
      upsert: jest.fn(),
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
    expense: { findFirst: jest.fn() },
  },
}))
jest.mock('@/lib/api', () => ({
  createExpense: jest.fn(),
  deleteExpense: jest.fn(),
  getGroupExpenses: jest.fn(),
}))
jest.mock('@/lib/random', () => ({ randomId: () => 'rid' }))

const p = prisma as any
const mk = (
  id: string,
  mode = 'SHARED',
  participants: any[] = [],
  deleteAt: Date | null = null,
) => ({
  id,
  name: id,
  mode,
  participants,
  deleteAt,
})

beforeEach(() => {
  jest.resetAllMocks()
  p.lineChat.updateMany.mockResolvedValue({ count: 1 })
})

describe('resolveTarget', () => {
  it('creates LineChat and personal group on first use, nothing on second', async () => {
    p.lineChat.findUnique.mockResolvedValueOnce(null)
    p.lineChat.create.mockResolvedValue({
      id: 'U1',
      type: 'user',
      homeGroupId: null,
      activeTripId: null,
    })
    p.group.create.mockResolvedValue(
      mk('g1', 'PERSONAL', [{ id: 'p1', name: 'Ann', active: true, extra: 1 }]),
    )
    const t = await store.resolveTarget(
      { chatType: 'user', chatId: 'U1', userId: 'U1' },
      'Ann',
    )
    expect(p.lineChat.create).toHaveBeenCalledWith({
      data: { id: 'U1', type: 'user' },
    })
    const data = p.group.create.mock.calls[0][0].data
    expect(data).toMatchObject({
      name: 'ส่วนตัว',
      mode: 'PERSONAL',
      lineChatId: 'U1',
      currency: '฿',
      currencyCode: 'THB',
    })
    expect(data.participants.create).toEqual([
      { id: 'rid', name: 'Ann', lineUserId: 'U1' },
    ])
    expect(p.lineChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'U1', homeGroupId: null },
      data: { homeGroupId: 'g1' },
    })
    expect(t.group.participants[0]).toEqual({
      id: 'p1',
      name: 'Ann',
      active: true,
    })
    expect(t.isTrip).toBe(false)

    jest.clearAllMocks()
    p.lineChat.findUnique.mockResolvedValue({ id: 'U1', homeGroupId: 'g1' })
    p.group.findUnique.mockResolvedValue(mk('g1', 'PERSONAL'))
    await store.resolveTarget({ chatType: 'user', chatId: 'U1', userId: 'U1' })
    expect(p.lineChat.create).not.toHaveBeenCalled()
    expect(p.group.create).not.toHaveBeenCalled()
  })

  it('creates a SHARED "กลุ่ม" group with no participants for group chats', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', homeGroupId: null })
    p.group.create.mockResolvedValue(mk('g2'))
    await store.resolveTarget({ chatType: 'group', chatId: 'C1', userId: 'U1' })
    const data = p.group.create.mock.calls[0][0].data
    expect(data).toMatchObject({ name: 'กลุ่ม', mode: 'SHARED' })
    expect(data.participants.create).toEqual([])
  })

  it('defaults owner name to ฉัน', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'U1', homeGroupId: null })
    p.group.create.mockResolvedValue(mk('g1', 'PERSONAL'))
    await store.resolveTarget({ chatType: 'user', chatId: 'U1', userId: 'U1' })
    expect(
      p.group.create.mock.calls[0][0].data.participants.create[0].name,
    ).toBe('ฉัน')
  })

  it('fits the owner name to 2-50 chars', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'U1', homeGroupId: null })
    p.group.create.mockResolvedValue(mk('g1', 'PERSONAL'))
    await store.resolveTarget(
      { chatType: 'user', chatId: 'U1', userId: 'U1' },
      'A',
    )
    expect(
      p.group.create.mock.calls[0][0].data.participants.create[0].name,
    ).toBe('A_')
  })

  it('treats a home group scheduled for deletion as dangling', async () => {
    p.lineChat.findUnique.mockResolvedValue({
      id: 'C1',
      homeGroupId: 'old',
      activeTripId: null,
    })
    p.group.findUnique.mockResolvedValue(mk('old', 'SHARED', [], new Date()))
    p.group.create.mockResolvedValue(mk('g9'))
    const t = await store.resolveTarget({ chatType: 'group', chatId: 'C1' })
    expect(p.lineChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'C1', homeGroupId: 'old' },
      data: { homeGroupId: 'g9' },
    })
    expect(t.group.id).toBe('g9')
  })

  it('clears an active trip scheduled for deletion', async () => {
    p.lineChat.findUnique.mockResolvedValue({
      id: 'C1',
      homeGroupId: 'g2',
      activeTripId: 't1',
    })
    p.group.findUnique.mockImplementation(async ({ where }: any) =>
      where.id === 'g2' ? mk('g2') : mk('t1', 'TRIP', [], new Date()),
    )
    const t = await store.resolveTarget({ chatType: 'group', chatId: 'C1' })
    expect(p.lineChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'C1', activeTripId: 't1' },
      data: { activeTripId: null },
    })
    expect(t).toMatchObject({ isTrip: false, group: { id: 'g2' } })
  })

  it('returns the active trip', async () => {
    p.lineChat.findUnique.mockResolvedValue({
      id: 'C1',
      homeGroupId: 'g2',
      activeTripId: 't1',
    })
    p.group.findUnique.mockResolvedValue(mk('t1', 'TRIP'))
    const t = await store.resolveTarget({ chatType: 'group', chatId: 'C1' })
    expect(t.isTrip).toBe(true)
    expect(t.group.id).toBe('t1')
  })

  it('clears a dangling active trip and falls back to home', async () => {
    p.lineChat.findUnique.mockResolvedValue({
      id: 'C1',
      homeGroupId: 'g2',
      activeTripId: 't1',
    })
    p.group.findUnique.mockImplementation(async ({ where }: any) =>
      where.id === 'g2' ? mk('g2') : null,
    )
    const t = await store.resolveTarget({ chatType: 'group', chatId: 'C1' })
    expect(p.lineChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'C1', activeTripId: 't1' },
      data: { activeTripId: null },
    })
    expect(t).toMatchObject({ isTrip: false, group: { id: 'g2' } })
  })

  it('recreates a dangling home group and updates homeGroupId', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', homeGroupId: 'gone' })
    p.group.findUnique.mockResolvedValue(null)
    p.group.create.mockResolvedValue(mk('g9'))
    const t = await store.resolveTarget({ chatType: 'group', chatId: 'C1' })
    expect(p.lineChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'C1', homeGroupId: 'gone' },
      data: { homeGroupId: 'g9' },
    })
    expect(t.group.id).toBe('g9')
  })

  it('re-reads the LineChat when creation races (P2002)', async () => {
    p.lineChat.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'C1', homeGroupId: 'g2' })
    p.lineChat.create.mockRejectedValue({ code: 'P2002' })
    p.group.findUnique.mockResolvedValue(mk('g2'))
    const t = await store.resolveTarget({ chatType: 'group', chatId: 'C1' })
    expect(t.group.id).toBe('g2')
    expect(p.group.create).not.toHaveBeenCalled()
  })

  it('rethrows non-P2002 errors on chat creation', async () => {
    p.lineChat.findUnique.mockResolvedValue(null)
    p.lineChat.create.mockRejectedValue(new Error('boom'))
    await expect(
      store.resolveTarget({ chatType: 'group', chatId: 'C1' }),
    ).rejects.toThrow('boom')
  })

  it('discards its group and uses the winner when home slot was claimed concurrently', async () => {
    p.lineChat.findUnique
      .mockResolvedValueOnce({ id: 'C1', homeGroupId: null })
      .mockResolvedValueOnce({ id: 'C1', homeGroupId: 'w' })
    p.group.create.mockResolvedValue(mk('mine'))
    p.lineChat.updateMany.mockResolvedValue({ count: 0 })
    p.group.findUnique.mockResolvedValue(mk('w'))
    const t = await store.resolveTarget({ chatType: 'group', chatId: 'C1' })
    expect(p.group.delete).toHaveBeenCalledWith({ where: { id: 'mine' } })
    expect(t.group.id).toBe('w')
  })
})

describe('ensureParticipant', () => {
  it('upserts by groupId_lineUserId and sets active', async () => {
    p.participant.upsert.mockResolvedValue({ id: 'p1', name: 'Bob', x: 1 })
    const r = await store.ensureParticipant('g', 'U2', 'Bob')
    expect(p.participant.upsert).toHaveBeenCalledWith({
      where: { groupId_lineUserId: { groupId: 'g', lineUserId: 'U2' } },
      create: {
        id: 'rid',
        groupId: 'g',
        lineUserId: 'U2',
        name: 'Bob',
        active: true,
      },
      update: { active: true },
    })
    expect(r).toEqual({ id: 'p1', name: 'Bob' })
  })

  it('with activate: false never re-activates an existing participant', async () => {
    p.participant.upsert.mockResolvedValue({ id: 'p1', name: 'Bob' })
    await store.ensureParticipant('g', 'U2', 'Bob', { activate: false })
    expect(p.participant.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ active: true }),
        update: {},
      }),
    )
  })

  it('fits new participant names to 2-50 chars', async () => {
    p.participant.upsert.mockResolvedValue({ id: 'p1', name: 'x' })
    await store.ensureParticipant('g', 'U2', 'A')
    expect(p.participant.upsert.mock.calls[0][0].create.name).toBe('A_')
    await store.ensureParticipant('g', 'U3', 'ก'.repeat(60))
    expect(p.participant.upsert.mock.calls[1][0].create.name).toBe(
      'ก'.repeat(50),
    )
  })
})

describe('participants and events', () => {
  it('findParticipantsByName returns every match', async () => {
    p.participant.findMany.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }])
    expect(await store.findParticipantsByName('g', 'Bob')).toEqual([
      { id: 'p1' },
      { id: 'p2' },
    ])
    expect(p.participant.findMany).toHaveBeenCalledWith({
      where: { groupId: 'g', name: 'Bob' },
      select: { id: true },
    })
    p.participant.findMany.mockResolvedValue([])
    expect(await store.findParticipantsByName('g', 'X')).toEqual([])
  })

  it('hasEventBeenRecorded checks notes prefix', async () => {
    p.expense.findFirst.mockResolvedValue({ id: 'e' })
    expect(await store.hasEventBeenRecorded('g', 'evt1')).toBe(true)
    expect(p.expense.findFirst.mock.calls[0][0].where).toEqual({
      groupId: 'g',
      notes: { startsWith: 'line:evt1' },
    })
    p.expense.findFirst.mockResolvedValue(null)
    expect(await store.hasEventBeenRecorded('g', 'evt2')).toBe(false)
  })

  it('setParticipantActive reports whether a participant matched', async () => {
    p.participant.updateMany.mockResolvedValue({ count: 1 })
    expect(await store.setParticipantActive('g', 'U', false)).toBe(true)
    expect(p.participant.updateMany).toHaveBeenCalledWith({
      where: { groupId: 'g', lineUserId: 'U' },
      data: { active: false },
    })
    p.participant.updateMany.mockResolvedValue({ count: 0 })
    expect(await store.setParticipantActive('g', 'U', true)).toBe(false)
  })
})

describe('createEntry', () => {
  const base = {
    groupId: 'g',
    payerId: 'p1',
    splitAmongIds: ['p1', 'p2'],
    title: 'เงินเดือน',
    webhookEventId: 'evt1',
    now: new Date('2026-12-09T20:00:00Z'),
  }
  it('stores income as a negative amount', async () => {
    await store.createEntry({ ...base, kind: 'INCOME', amountMinor: 50000 })
    const [values, gid, pid] = (createExpense as jest.Mock).mock.calls[0]
    expect(values).toMatchObject({
      amount: -50000,
      kind: 'INCOME',
      notes: 'line:evt1',
      splitMode: 'EVENLY',
      paidBy: 'p1',
      isReimbursement: false,
      recurrenceRule: 'NONE',
      documents: [],
      paidFor: [
        { participant: 'p1', shares: 100 },
        { participant: 'p2', shares: 100 },
      ],
    })
    // 2026-12-10 03:00 Bangkok
    expect(values.expenseDate.toISOString()).toBe('2026-12-10T00:00:00.000Z')
    expect([gid, pid]).toEqual(['g', 'p1'])
  })
  it('stores expense as positive', async () => {
    await store.createEntry({ ...base, kind: 'EXPENSE', amountMinor: 12000 })
    expect((createExpense as jest.Mock).mock.calls[0][0].amount).toBe(12000)
  })
  it('validates with the expense form schema before saving', async () => {
    await expect(
      store.createEntry({
        ...base,
        title: 'x',
        kind: 'EXPENSE',
        amountMinor: 1,
      }),
    ).rejects.toThrow()
    await expect(
      store.createEntry({
        ...base,
        splitAmongIds: [],
        kind: 'EXPENSE',
        amountMinor: 1,
      }),
    ).rejects.toThrow()
    expect(createExpense).not.toHaveBeenCalled()
  })
})

describe('deleteLastOwnEntry', () => {
  it('returns null when no rows', async () => {
    p.expense.findFirst.mockResolvedValue(null)
    expect(await store.deleteLastOwnEntry('g', 'p1')).toBeNull()
    expect(deleteExpense).not.toHaveBeenCalled()
  })
  it('deletes only the newest own row and returns positive amount', async () => {
    p.expense.findFirst.mockResolvedValue({
      id: 'e1',
      title: 'เงินเดือน',
      amount: -50000,
    })
    const r = await store.deleteLastOwnEntry('g', 'p1')
    // Undo what was typed in LINE: newest LINE-created, non-reimbursement row.
    expect(p.expense.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          groupId: 'g',
          paidById: 'p1',
          isReimbursement: false,
          notes: { startsWith: 'line:' },
        },
        orderBy: { createdAt: 'desc' },
      }),
    )
    expect(deleteExpense).toHaveBeenCalledWith('g', 'e1', 'p1')
    expect(r).toEqual({ title: 'เงินเดือน', amountMinor: 50000 })
  })
})

describe('listExpenses', () => {
  it('is unpaged getGroupExpenses', async () => {
    ;(getGroupExpenses as jest.Mock).mockResolvedValue([1])
    expect(await store.listExpenses('g')).toEqual([1])
    expect(getGroupExpenses).toHaveBeenCalledWith('g')
  })
})

describe('trips', () => {
  it('startTrip returns already-active without creating', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', activeTripId: 't1' })
    p.group.findUnique.mockResolvedValue(mk('t1', 'TRIP'))
    expect(await store.startTrip('C1', 'Phuket')).toBe('already-active')
    expect(p.group.create).not.toHaveBeenCalled()
  })
  it('startTrip creates a TRIP group and sets activeTripId', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', activeTripId: null })
    p.group.create.mockResolvedValue(mk('t2', 'TRIP'))
    const t = await store.startTrip('C1', 'Phuket')
    expect(p.group.create.mock.calls[0][0].data).toMatchObject({
      name: 'Phuket',
      mode: 'TRIP',
      lineChatId: 'C1',
      currencyCode: 'THB',
    })
    expect(p.lineChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'C1', activeTripId: null },
      data: { activeTripId: 't2' },
    })
    expect(t).toMatchObject({ id: 't2' })
  })
  it('startTrip treats a dangling activeTripId as none', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', activeTripId: 'gone' })
    p.group.findUnique.mockResolvedValue(null)
    p.group.create.mockResolvedValue(mk('t3', 'TRIP'))
    await store.startTrip('C1', 'X')
    expect(p.lineChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'C1', activeTripId: 'gone' },
      data: { activeTripId: 't3' },
    })
  })
  it('startTrip loses a race gracefully', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', activeTripId: null })
    p.group.create.mockResolvedValue(mk('t2', 'TRIP'))
    p.lineChat.updateMany.mockResolvedValue({ count: 0 })
    expect(await store.startTrip('C1', 'X')).toBe('already-active')
    expect(p.group.delete).toHaveBeenCalledWith({ where: { id: 't2' } })
  })
  it('endTrip with none', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', activeTripId: null })
    expect(await store.endTrip('C1')).toBe('none-active')
    expect(p.group.update).not.toHaveBeenCalled()
  })
  it('endTrip with dangling id clears it (CAS)', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', activeTripId: 'gone' })
    p.group.findUnique.mockResolvedValue(null)
    expect(await store.endTrip('C1')).toBe('none-active')
    expect(p.lineChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'C1', activeTripId: 'gone' },
      data: { activeTripId: null },
    })
    expect(p.lineChat.update).not.toHaveBeenCalled()
  })
  it('endTrip treats a trip scheduled for deletion as dangling', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', activeTripId: 't1' })
    p.group.findUnique.mockResolvedValue(mk('t1', 'TRIP', [], new Date()))
    expect(await store.endTrip('C1')).toBe('none-active')
    expect(p.group.update).not.toHaveBeenCalled()
  })
  it('endTrip closes the trip and clears activeTripId (CAS)', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', activeTripId: 't1' })
    p.group.findUnique.mockResolvedValue(mk('t1', 'TRIP'))
    const t = await store.endTrip('C1')
    expect(p.lineChat.updateMany).toHaveBeenCalledWith({
      where: { id: 'C1', activeTripId: 't1' },
      data: { activeTripId: null },
    })
    expect(p.group.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { status: 'CLOSED' },
    })
    expect(p.lineChat.update).not.toHaveBeenCalled()
    expect(t).toMatchObject({ id: 't1' })
  })
  it('endTrip that loses the race closes nothing', async () => {
    p.lineChat.findUnique.mockResolvedValue({ id: 'C1', activeTripId: 't1' })
    p.group.findUnique.mockResolvedValue(mk('t1', 'TRIP'))
    p.lineChat.updateMany.mockResolvedValue({ count: 0 })
    expect(await store.endTrip('C1')).toBe('none-active')
    expect(p.group.update).not.toHaveBeenCalled()
  })
})
