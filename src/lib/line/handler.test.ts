import type { webhook } from '@line/bot-sdk'
import type { GroupLike } from './format'
import { handleEvent, LineClientLike } from './handler'
import type { LineStore, Source } from './store'

type Expense = Awaited<ReturnType<LineStore['listExpenses']>>[number]

type FakeParticipant = {
  id: string
  name: string
  active: boolean
  lineUserId?: string
}
type FakeGroup = {
  id: string
  name: string
  mode: GroupLike['mode']
  participants: FakeParticipant[]
}
type FakeEntry = {
  id: string
  groupId: string
  payerId: string
  splitAmongIds: string[]
  kind: 'EXPENSE' | 'INCOME'
  title: string
  amountMinor: number
  webhookEventId: string
  now: Date
}

function makeStore() {
  let seq = 0
  const nextId = (p: string) => `${p}${++seq}`
  const chats = new Map<
    string,
    { homeGroupId?: string; activeTripId?: string }
  >()
  const groups = new Map<string, FakeGroup>()
  const entries: FakeEntry[] = []

  const toLike = (g: FakeGroup): GroupLike => ({
    id: g.id,
    name: g.name,
    mode: g.mode,
    participants: g.participants.map(({ id, name, active }) => ({
      id,
      name,
      active,
    })),
  })
  const newGroup = (name: string, mode: GroupLike['mode']) => {
    const g: FakeGroup = { id: nextId('grp'), name, mode, participants: [] }
    groups.set(g.id, g)
    return g
  }

  const store: LineStore = {
    async resolveTarget(src, ownerName) {
      let chat = chats.get(src.chatId)
      if (!chat) {
        chat = {}
        chats.set(src.chatId, chat)
      }
      if (chat.activeTripId) {
        const trip = groups.get(chat.activeTripId)!
        return { chatId: src.chatId, group: toLike(trip), isTrip: true }
      }
      if (!chat.homeGroupId) {
        const personal = src.chatType === 'user'
        const g = newGroup(
          personal ? 'ส่วนตัว' : 'กลุ่ม',
          personal ? 'PERSONAL' : 'SHARED',
        )
        if (personal) {
          g.participants.push({
            id: nextId('p'),
            name: ownerName ?? 'ฉัน',
            active: true,
            lineUserId: src.userId ?? src.chatId,
          })
        }
        chat.homeGroupId = g.id
      }
      const home = groups.get(chat.homeGroupId)!
      return { chatId: src.chatId, group: toLike(home), isTrip: false }
    },
    async ensureParticipant(groupId, lineUserId, name, opts) {
      const g = groups.get(groupId)!
      let p = g.participants.find((x) => x.lineUserId === lineUserId)
      if (p) {
        if (opts?.activate ?? true) p.active = true
      } else {
        p = { id: nextId('p'), name, active: true, lineUserId }
        g.participants.push(p)
      }
      return { id: p.id, name: p.name }
    },
    async findParticipantsByName(groupId, name) {
      return groups
        .get(groupId)!
        .participants.filter((x) => x.name === name)
        .map((x) => ({ id: x.id }))
    },
    async hasEventBeenRecorded(groupId, webhookEventId) {
      // Mirrors the Prisma store: notes startsWith `line:${webhookEventId}`.
      return entries.some(
        (e) =>
          e.groupId === groupId && e.webhookEventId.startsWith(webhookEventId),
      )
    },
    async createEntry(p) {
      entries.push({ id: nextId('e'), ...p })
    },
    async deleteLastOwnEntry(groupId, participantId) {
      for (let i = entries.length - 1; i >= 0; i--) {
        const e = entries[i]
        if (e.groupId === groupId && e.payerId === participantId) {
          entries.splice(i, 1)
          return { title: e.title, amountMinor: e.amountMinor }
        }
      }
      return null
    },
    async listExpenses(groupId) {
      const g = groups.get(groupId)!
      const nameOf = (id: string) =>
        g.participants.find((p) => p.id === id)?.name ?? id
      return entries
        .filter((e) => e.groupId === groupId)
        .reverse()
        .map(
          (e) =>
            ({
              id: e.id,
              title: e.title,
              amount: e.kind === 'INCOME' ? -e.amountMinor : e.amountMinor,
              kind: e.kind,
              expenseDate: new Date(e.now.toISOString().slice(0, 10)),
              createdAt: e.now,
              isReimbursement: false,
              splitMode: 'EVENLY',
              category: { id: 0, grouping: 'g', name: 'n' },
              paidBy: { id: e.payerId, name: nameOf(e.payerId) },
              paidFor: e.splitAmongIds.map((id) => ({
                participant: { id, name: nameOf(id) },
                shares: 100,
              })),
            }) as unknown as Expense,
        )
    },
    async startTrip(chatId, name) {
      const chat = chats.get(chatId)
      if (!chat) throw new Error(`Unknown LINE chat ${chatId}`)
      if (chat.activeTripId) return 'already-active'
      const trip = newGroup(name, 'TRIP')
      chat.activeTripId = trip.id
      return toLike(trip)
    },
    async endTrip(chatId) {
      const chat = chats.get(chatId)
      if (!chat?.activeTripId) return 'none-active'
      const trip = groups.get(chat.activeTripId)!
      chat.activeTripId = undefined
      return toLike(trip)
    },
    async setParticipantActive(groupId, lineUserId, active) {
      const p = groups
        .get(groupId)!
        .participants.find((x) => x.lineUserId === lineUserId)
      if (!p) return false
      p.active = active
      return true
    },
  }

  /** Seeds the SHARED home group of a LINE group chat with participants. */
  async function seedGroup(chatId: string, people: [string, string][]) {
    const t = await store.resolveTarget({ chatType: 'group', chatId })
    const g = groups.get(t.group.id)!
    for (const [lineUserId, name] of people) {
      g.participants.push({ id: nextId('p'), name, active: true, lineUserId })
    }
    return g
  }

  return { store, chats, groups, entries, seedGroup }
}

function makeClient(names: Record<string, string> = {}) {
  const replies: { token: string; text: string }[] = []
  const client: LineClientLike = {
    async replyText(token, text) {
      replies.push({ token, text })
    },
    async getDisplayName(src: Source) {
      return names[src.userId ?? ''] ?? 'ไม่ทราบชื่อ'
    },
  }
  return { client, replies }
}

const NOW = new Date('2026-12-09T05:00:00Z')
const BASE = 'https://app.test'

let evSeq = 0
function textEvent(
  text: string,
  source: webhook.Source,
  opts: { id?: string; mentionees?: webhook.Mentionee[] } = {},
): webhook.Event {
  return {
    type: 'message',
    replyToken: 'rt',
    source,
    timestamp: 0,
    mode: 'active',
    webhookEventId: opts.id ?? `ev${++evSeq}`,
    deliveryContext: { isRedelivery: false },
    message: {
      type: 'text',
      id: 'm1',
      text,
      quoteToken: 'q',
      ...(opts.mentionees ? { mention: { mentionees: opts.mentionees } } : {}),
    },
  } as webhook.Event
}

const USER: webhook.Source = { type: 'user', userId: 'U1' }
const groupSrc = (userId?: string): webhook.Source =>
  ({
    type: 'group',
    groupId: 'G1',
    ...(userId ? { userId } : {}),
  }) as webhook.Source

function setup(names: Record<string, string> = {}) {
  const s = makeStore()
  const c = makeClient({ U1: 'เอ', U2: 'บี', U3: 'ซี', U4: 'ดี', ...names })
  const deps = {
    store: s.store,
    client: c.client,
    baseUrl: BASE,
    now: () => NOW,
  }
  const send = (ev: webhook.Event) => handleEvent(ev, deps)
  const lastReply = () => c.replies[c.replies.length - 1]?.text
  return { ...s, ...c, deps, send, lastReply }
}

describe('handleEvent: 1:1', () => {
  it('saves a bare entry in the PERSONAL group', async () => {
    const t = setup()
    await t.send(textEvent('ข้าว 60', USER))
    expect(t.entries).toHaveLength(1)
    const g = t.groups.get(t.entries[0].groupId)!
    expect(g.mode).toBe('PERSONAL')
    expect(t.entries[0]).toMatchObject({
      kind: 'EXPENSE',
      title: 'ข้าว',
      amountMinor: 6000,
      splitAmongIds: [t.entries[0].payerId],
      now: NOW,
    })
    expect(g.participants).toHaveLength(1)
    expect(t.lastReply()).toContain('✅ ข้าว 60 ฿')
    expect(t.lastReply()).toContain('บันทึกในบันทึกส่วนตัว')
  })

  it('PERSONAL entries split [payer] only, ignoring tags and other members', async () => {
    const t = setup()
    await t.send(textEvent('ข้าว 60 @แอน', USER))
    expect(t.lastReply()).not.toContain('ไม่พบ')
    const g = [...t.groups.values()].find((x) => x.mode === 'PERSONAL')!
    const me = g.participants[0]
    expect(t.entries[0].splitAmongIds).toEqual([me.id])
    // A second active member (e.g. added on the web) is not split with.
    g.participants.push({ id: 'pX', name: 'X', active: true })
    await t.send(textEvent('กาแฟ 50', USER))
    expect(t.entries[1].splitAmongIds).toEqual([me.id])
    expect(g.participants.map((p) => p.name)).toEqual(['เอ', 'X'])
  })

  it('replies "ไม่เข้าใจ" + help to unknown text', async () => {
    const t = setup()
    await t.send(textEvent('สวัสดี', USER))
    expect(t.lastReply()).toContain('ไม่เข้าใจ')
    expect(t.lastReply()).toContain('วิธีใช้')
    expect(t.entries).toHaveLength(0)
  })

  it('rejects group-only commands', async () => {
    const t = setup()
    for (const text of ['/ทริป เชียงใหม่', '/จบทริป', '/เข้าร่วม', '/ออก']) {
      await t.send(textEvent(text, USER))
      expect(t.lastReply()).toBe('ใช้ได้ในแชตกลุ่มเท่านั้น')
    }
    expect([...t.chats.values()].some((c) => c.activeTripId)).toBe(false)
  })

  it('สรุป sends the personal summary with the personal link', async () => {
    const t = setup()
    await t.send(textEvent('ข้าว 60\n+เงินเดือน 25000', USER))
    await t.send(textEvent('สรุป', USER))
    const gid = t.entries[0].groupId
    expect(t.lastReply()).toContain('📊 สรุป ธ.ค. 2569')
    expect(t.lastReply()).toContain('รายรับ 25,000 ฿')
    expect(t.lastReply()).toContain('รายจ่าย 60 ฿')
    expect(t.lastReply()).toContain(`${BASE}/groups/${gid}`)
  })

  it('ลิงก์ in 1:1 returns the personal group link', async () => {
    const t = setup()
    await t.send(textEvent('ลิงก์', USER))
    const [g] = [...t.groups.values()]
    expect(g.mode).toBe('PERSONAL')
    expect(t.lastReply()).toContain(`${BASE}/groups/${g.id}`)
  })

  it('ล่าสุด lists recent entries', async () => {
    const t = setup()
    await t.send(textEvent('กาแฟ 45', USER))
    await t.send(textEvent('ล่าสุด', USER))
    expect(t.lastReply()).toContain('🧾 รายการล่าสุด')
    expect(t.lastReply()).toContain('กาแฟ 45 ฿')
  })

  it('ลบ deletes the sender’s last entry', async () => {
    const t = setup()
    await t.send(textEvent('ข้าว 60', USER))
    await t.send(textEvent('กาแฟ 45', USER))
    await t.send(textEvent('ลบ', USER))
    expect(t.entries.map((e) => e.title)).toEqual(['ข้าว'])
    expect(t.lastReply()).toBe('🗑️ ลบแล้ว: กาแฟ 45 ฿')
  })

  it('follow → 1:1 help', async () => {
    const t = setup()
    await t.send({
      type: 'follow',
      replyToken: 'rt',
      source: USER,
      timestamp: 0,
      mode: 'active',
      webhookEventId: 'f1',
      deliveryContext: { isRedelivery: false },
      follow: { isUnblocked: false },
    } as webhook.Event)
    expect(t.lastReply()).toMatch(/^วิธีใช้\n/)
  })
})

describe('handleEvent: group entries', () => {
  it('splits an untagged entry among all active participants', async () => {
    const t = setup()
    await t.seedGroup('G1', [
      ['U2', 'บี'],
      ['U3', 'ซี'],
      ['U4', 'ดี'],
    ])
    await t.send(textEvent('-ที่พัก 3000', groupSrc('U1')))
    expect(t.entries).toHaveLength(1)
    expect(t.entries[0].splitAmongIds).toHaveLength(4)
    expect(t.lastReply()).toContain('หาร 4 คน')
    expect(t.lastReply()).toContain('บันทึกในกลุ่ม กลุ่ม')
  })

  it('excludes participants who left', async () => {
    const t = setup()
    await t.seedGroup('G1', [
      ['U2', 'บี'],
      ['U3', 'ซี'],
    ])
    await t.send(textEvent('/ออก', groupSrc('U3')))
    expect(t.lastReply()).toContain('ออกจาก')
    await t.send(textEvent('-ข้าว 300', groupSrc('U1')))
    expect(t.entries[0].splitAmongIds).toHaveLength(2)
  })

  it('records the sender as payer', async () => {
    const t = setup()
    await t.send(textEvent('+มัดจำคืน 500', groupSrc('U1')))
    const g = t.groups.get(t.entries[0].groupId)!
    const payer = g.participants.find((p) => p.id === t.entries[0].payerId)!
    expect(payer).toMatchObject({ lineUserId: 'U1', name: 'เอ' })
    expect(t.entries[0].kind).toBe('INCOME')
    expect(t.lastReply()).toContain('💰 มัดจำคืน 500 ฿')
  })

  it('trip lifecycle routes entries to the trip and back', async () => {
    const t = setup()
    await t.send(textEvent('/ทริป เชียงใหม่', groupSrc('U1')))
    expect(t.lastReply()).toContain('เชียงใหม่')
    await t.send(textEvent('-ข้าว 600', groupSrc('U1')))
    const trip = t.groups.get(t.entries[0].groupId)!
    expect(trip).toMatchObject({ mode: 'TRIP', name: 'เชียงใหม่' })
    expect(t.lastReply()).toContain('บันทึกในทริปเชียงใหม่')

    await t.send(textEvent('/จบทริป', groupSrc('U1')))
    expect(t.lastReply()).toContain('📊 ทริปเชียงใหม่')
    expect(t.lastReply()).toContain('รวม 600 ฿')
    expect(t.lastReply()).toContain(`${BASE}/groups/${trip.id}`)

    await t.send(textEvent('-น้ำ 20', groupSrc('U1')))
    const after = t.groups.get(t.entries[1].groupId)!
    expect(after.mode).toBe('SHARED')
  })

  it('/ทริป adds the sender to the new trip', async () => {
    const t = setup()
    await t.send(textEvent('/ทริป ภูเก็ต', groupSrc('U2')))
    const trip = [...t.groups.values()].find((g) => g.mode === 'TRIP')!
    expect(trip.participants).toEqual([
      expect.objectContaining({ lineUserId: 'U2', name: 'บี', active: true }),
    ])
  })

  it('/ทริป rejects names outside 2–50 chars', async () => {
    const t = setup()
    await t.send(textEvent('/ทริป A', groupSrc('U1')))
    expect(t.lastReply()).toBe('ชื่อทริปต้องยาว 2–50 ตัวอักษร')
    await t.send(textEvent(`/ทริป ${'ก'.repeat(51)}`, groupSrc('U1')))
    expect(t.lastReply()).toBe('ชื่อทริปต้องยาว 2–50 ตัวอักษร')
    expect([...t.groups.values()].some((g) => g.mode === 'TRIP')).toBe(false)
    await t.send(textEvent(`/ทริป ${'ก'.repeat(50)}`, groupSrc('U1')))
    expect([...t.groups.values()].some((g) => g.mode === 'TRIP')).toBe(true)
  })

  it('/ทริป while one is open mentions /จบทริป', async () => {
    const t = setup()
    await t.send(textEvent('/ทริป เชียงใหม่', groupSrc('U1')))
    await t.send(textEvent('/ทริป ภูเก็ต', groupSrc('U1')))
    expect(t.lastReply()).toContain('/จบทริป')
    expect(t.lastReply()).toContain('เชียงใหม่')
    expect(
      [...t.groups.values()].filter((g) => g.mode === 'TRIP'),
    ).toHaveLength(1)
  })

  it('/จบทริป with none open', async () => {
    const t = setup()
    await t.send(textEvent('/จบทริป', groupSrc('U1')))
    expect(t.lastReply()).toBe('ไม่มีทริปที่เปิดอยู่')
  })

  it('/เข้าร่วม adds the sender to the current target', async () => {
    const t = setup()
    await t.send(textEvent('/เข้าร่วม', groupSrc('U3')))
    const [g] = [...t.groups.values()]
    expect(g.participants).toEqual([
      expect.objectContaining({ lineUserId: 'U3', name: 'ซี', active: true }),
    ])
    expect(t.lastReply()).toContain('ซี')
  })

  it('a fully duplicate redelivery re-confirms and creates 0 rows', async () => {
    const t = setup()
    const ev = textEvent('-ข้าว 600\n-น้ำ 20', groupSrc('U1'), { id: 'dup' })
    await t.send(ev)
    expect(t.entries.map((e) => e.webhookEventId)).toEqual(['dup/0/', 'dup/1/'])
    const first = t.lastReply()
    await t.send(ev)
    expect(t.entries).toHaveLength(2)
    expect(t.replies).toHaveLength(2)
    expect(t.lastReply()).toBe(first)
    expect(t.lastReply()).toContain('✅ ข้าว 600 ฿')
    expect(t.lastReply()).toContain('✅ น้ำ 20 ฿')
  })

  it('redelivery after a failure on line 2 of 3 saves only missing lines', async () => {
    const t = setup()
    const create = t.store.createEntry
    let calls = 0
    t.store.createEntry = async (p) => {
      if (++calls === 2) throw new Error('db hiccup')
      return create(p)
    }
    const ev = textEvent('-ข้าว 600\n-น้ำ 20\n-ขนม 45', groupSrc('U1'), {
      id: 'ev',
    })
    await expect(t.send(ev)).rejects.toThrow('db hiccup')
    expect(t.entries.map((e) => e.title)).toEqual(['ข้าว'])
    expect(t.replies).toHaveLength(0)

    await t.send(ev)
    expect(t.entries).toHaveLength(3)
    expect(t.entries.map((e) => e.webhookEventId).sort()).toEqual([
      'ev/0/',
      'ev/1/',
      'ev/2/',
    ])
    expect(new Set(t.entries.map((e) => e.title))).toEqual(
      new Set(['ข้าว', 'น้ำ', 'ขนม']),
    )
    for (const line of ['✅ ข้าว 600 ฿', '✅ น้ำ 20 ฿', '✅ ขนม 45 ฿']) {
      expect(t.lastReply()).toContain(line)
    }
  })

  it('line /1/ is not mistaken for /10/ (prefix-safe ids)', async () => {
    const t = setup()
    const text = Array.from({ length: 11 }, (_, i) => `-x${i} ${i + 1}`).join(
      '\n',
    )
    const ev = textEvent(text, groupSrc('U1'), { id: 'big' })
    // Pretend only line 10 was saved by an earlier attempt.
    const create = t.store.createEntry
    let n = 0
    t.store.createEntry = async (p) => {
      if (n++ === 0) return create({ ...p, webhookEventId: 'big/10/' })
      throw new Error('stop')
    }
    await expect(t.send(ev)).rejects.toThrow('stop')
    t.store.createEntry = create
    await t.send(ev)
    expect(t.entries).toHaveLength(11)
  })

  it('tagged + untagged lines land in one group, named in the reply', async () => {
    const t = setup()
    await t.seedGroup('G1', [
      ['U2', 'บี'],
      ['U3', 'ซี'],
    ])
    await t.send(textEvent('/ทริป เชียงใหม่', groupSrc('U1')))
    await t.send(textEvent('/เข้าร่วม', groupSrc('U2')))
    await t.send(textEvent('-ข้าว 600 @บี\n-น้ำ 20', groupSrc('U1')))
    const trip = [...t.groups.values()].find((g) => g.mode === 'TRIP')!
    expect(t.entries.map((e) => e.groupId)).toEqual([trip.id, trip.id])
    expect(t.entries[1].splitAmongIds).toHaveLength(2)
    expect(t.lastReply()).toContain('บันทึกในทริปเชียงใหม่')
    expect(t.lastReply()).toContain('หาร 1 คน')
    expect(t.lastReply()).toContain('หาร 2 คน')
  })

  it('resolves the target once: a trip opened mid-message does not split write and reply', async () => {
    const t = setup()
    await t.seedGroup('G1', [['U2', 'บี']])
    const resolve = t.store.resolveTarget
    let calls = 0
    t.store.resolveTarget = async (src, owner) => {
      const r = await resolve(src, owner)
      // A concurrent /ทริป lands right after the first resolution.
      if (++calls === 1) await t.store.startTrip(src.chatId, 'แทรก')
      return r
    }
    await t.send(textEvent('-ข้าว 600 @บี\n-น้ำ 20', groupSrc('U1')))
    const shared = [...t.groups.values()].find((g) => g.mode === 'SHARED')!
    expect(calls).toBe(1)
    expect(t.entries.map((e) => e.groupId)).toEqual([shared.id, shared.id])
    expect(t.entries[1].splitAmongIds).toHaveLength(2)
    expect(t.lastReply()).toContain('บันทึกในกลุ่ม กลุ่ม')
    expect(t.lastReply()).not.toContain('แทรก')
  })

  it('a leaver who posts an entry is active again and pays', async () => {
    const t = setup()
    const g = await t.seedGroup('G1', [
      ['U1', 'เอ'],
      ['U2', 'บี'],
    ])
    await t.send(textEvent('/ออก', groupSrc('U1')))
    const me = g.participants.find((p) => p.lineUserId === 'U1')!
    expect(me.active).toBe(false)
    await t.send(textEvent('-ข้าว 100', groupSrc('U1')))
    expect(me.active).toBe(true)
    expect(t.entries[0].payerId).toBe(me.id)
    expect(t.entries[0].splitAmongIds).toContain(me.id)
    expect(t.lastReply()).toContain('หาร 2 คน')
  })

  it('tagging a leaver does not re-activate them nor add them to untagged lines', async () => {
    const t = setup()
    const g = await t.seedGroup('G1', [
      ['U2', 'บี'],
      ['U3', 'ซี'],
    ])
    await t.send(textEvent('/ออก', groupSrc('U3')))
    const text = '-ข้าว 300 @ซี\n-น้ำ 100'
    await t.send(
      textEvent(text, groupSrc('U1'), {
        mentionees: [
          { type: 'user', index: text.indexOf('@ซี'), length: 3, userId: 'U3' },
        ],
      }),
    )
    const id = (lu: string) =>
      g.participants.find((p) => p.lineUserId === lu)!.id
    expect(g.participants.find((p) => p.lineUserId === 'U3')!.active).toBe(
      false,
    )
    expect(t.entries[0].splitAmongIds).toEqual([id('U3')])
    expect(t.entries[1].splitAmongIds.sort()).toEqual(
      [id('U1'), id('U2')].sort(),
    )
    await t.send(textEvent('-ขนม 90', groupSrc('U1')))
    expect(t.entries[2].splitAmongIds).not.toContain(id('U3'))
  })

  it('a newly tagged member is only in the split of the tagging line', async () => {
    const t = setup({ U9: 'บอส' })
    const g = await t.seedGroup('G1', [['U2', 'บี']])
    const text = '-ข้าว 300 @บอส\n-น้ำ 100'
    await t.send(
      textEvent(text, groupSrc('U1'), {
        mentionees: [
          {
            type: 'user',
            index: text.indexOf('@บอส'),
            length: 4,
            userId: 'U9',
          },
        ],
      }),
    )
    const boss = g.participants.find((p) => p.lineUserId === 'U9')!
    expect(t.entries[0].splitAmongIds).toEqual([boss.id])
    expect(t.entries[1].splitAmongIds).not.toContain(boss.id)
    expect(t.entries[1].splitAmongIds).toHaveLength(2)
  })

  it('an ambiguous @name saves nothing and asks for a LINE tag', async () => {
    const t = setup()
    await t.seedGroup('G1', [
      ['U2', 'บี'],
      ['U3', 'บี'],
    ])
    await t.send(textEvent('-ข้าว 100 @บี', groupSrc('U1')))
    expect(t.lastReply()).toBe('ชื่อ @บี ซ้ำ กรุณาแท็กผ่าน LINE')
    expect(t.entries).toHaveLength(0)
  })

  it('a LINE mention of the sender (by userId) is a normal tag', async () => {
    const t = setup()
    const g = await t.seedGroup('G1', [['U2', 'บี']])
    const text = '-ข้าว 600 @เอ @บี'
    await t.send(
      textEvent(text, groupSrc('U1'), {
        mentionees: [
          { type: 'user', index: text.indexOf('@เอ'), length: 3, userId: 'U1' },
        ],
      }),
    )
    const id = (lu: string) =>
      g.participants.find((p) => p.lineUserId === lu)!.id
    expect(t.entries[0].payerId).toBe(id('U1'))
    expect(t.entries[0].splitAmongIds.sort()).toEqual(
      [id('U1'), id('U2')].sort(),
    )
    expect(t.lastReply()).toContain('หาร 2 คน')
  })

  it('ignores group chatter silently', async () => {
    const t = setup()
    await t.send(textEvent('คุยเล่น 5 คน', groupSrc('U1')))
    expect(t.replies).toHaveLength(0)
    expect(t.entries).toHaveLength(0)
  })

  it('ลบ with no own entries', async () => {
    const t = setup()
    await t.seedGroup('G1', [['U2', 'บี']])
    await t.send(textEvent('-ข้าว 100', groupSrc('U2')))
    await t.send(textEvent('ลบ', groupSrc('U1')))
    expect(t.lastReply()).toBe('ยังไม่มีรายการของคุณ')
    expect(t.entries).toHaveLength(1)
  })

  it('requires a sender userId for entries', async () => {
    const t = setup()
    await t.send(textEvent('-ข้าว 600', groupSrc()))
    expect(t.lastReply()).toBe('ระบุผู้ส่งไม่ได้')
    expect(t.entries).toHaveLength(0)
  })

  it('unknown @name without mention userId → ไม่พบ, nothing saved', async () => {
    const t = setup()
    await t.seedGroup('G1', [['U2', 'บี']])
    await t.send(textEvent('-ข้าว 600 @ซี', groupSrc('U1')))
    expect(t.lastReply()).toBe('ไม่พบ @ซี')
    expect(t.entries).toHaveLength(0)
    // Sender was not added either: nothing written.
    const [g] = [...t.groups.values()]
    expect(g.participants.map((p) => p.lineUserId)).toEqual(['U2'])
  })

  it('nothing is saved when any line has an unknown tag', async () => {
    const t = setup()
    await t.seedGroup('G1', [['U2', 'บี']])
    await t.send(textEvent('-ข้าว 600 @บี\n-น้ำ 20 @ซี', groupSrc('U1')))
    expect(t.lastReply()).toBe('ไม่พบ @ซี')
    expect(t.entries).toHaveLength(0)
  })

  it('tags matched by name split among tagged only (+ @ฉัน)', async () => {
    const t = setup()
    const g = await t.seedGroup('G1', [
      ['U2', 'บี'],
      ['U3', 'ซี'],
      ['U4', 'ดี'],
    ])
    await t.send(textEvent('-ข้าว 600 @บี @ซี', groupSrc('U1')))
    const ids = (lu: string) =>
      g.participants.find((p) => p.lineUserId === lu)!.id
    expect(t.entries[0].splitAmongIds).toEqual([ids('U2'), ids('U3')])
    expect(t.lastReply()).toContain('หาร 2 คน')

    await t.send(textEvent('-น้ำ 30 @บี @ฉัน', groupSrc('U1')))
    expect(t.entries[1].splitAmongIds.sort()).toEqual(
      [ids('U1'), ids('U2')].sort(),
    )
  })

  it('resolves a tag via mentionee userId and adds the new member', async () => {
    const t = setup({ U9: 'Big Boss' })
    await t.seedGroup('G1', [['U2', 'บี']])
    const text = '-ข้าว 600 @Big Boss'
    const index = text.indexOf('@')
    await t.send(
      textEvent(text, groupSrc('U1'), {
        mentionees: [{ type: 'user', index, length: 9, userId: 'U9' }],
      }),
    )
    const [g] = [...t.groups.values()]
    const boss = g.participants.find((p) => p.lineUserId === 'U9')!
    expect(boss).toMatchObject({ name: 'Big Boss', active: true })
    expect(t.entries[0].splitAmongIds).toEqual([boss.id])
    expect(t.lastReply()).toContain('หาร 1 คน')
  })

  it('skips the bot mentionee (isSelf) when resolving names', async () => {
    const t = setup()
    const text = '-ข้าว 600 @บอท'
    await t.send(
      textEvent(text, groupSrc('U1'), {
        mentionees: [
          {
            type: 'user',
            index: text.indexOf('@'),
            length: 4,
            userId: 'UBOT',
            isSelf: true,
          },
        ],
      }),
    )
    expect(t.lastReply()).toBe('ไม่พบ @บอท')
    expect(t.entries).toHaveLength(0)
  })

  it('invalid-only group lines: reply only when a digit is present', async () => {
    const t = setup()
    await t.send(textEvent('-----', groupSrc('U1')))
    await t.send(textEvent('+1', groupSrc('U1')))
    await t.send(textEvent('- เอาของไปด้วย\n- ร่ม', groupSrc('U1')))
    expect(t.replies).toHaveLength(0)
    await t.send(textEvent('-ข้าว 0', groupSrc('U1')))
    expect(t.lastReply()).toBe('⚠️ อ่านไม่ออก: -ข้าว 0')
    expect(t.entries).toHaveLength(0)
  })

  it('reports invalid lines alongside saved ones', async () => {
    const t = setup()
    await t.send(textEvent('-ข้าว 600\n-น้ำ', groupSrc('U1')))
    expect(t.entries).toHaveLength(1)
    expect(t.lastReply()).toContain('⚠️ อ่านไม่ออก: -น้ำ')
  })
})

describe('handleEvent: group commands', () => {
  it('สรุป sends the group summary', async () => {
    const t = setup()
    await t.seedGroup('G1', [['U2', 'บี']])
    await t.send(textEvent('-ข้าว 600', groupSrc('U1')))
    await t.send(textEvent('สรุป เดือนที่แล้ว', groupSrc('U1')))
    expect(t.lastReply()).toContain('📊 กลุ่ม')
    expect(t.lastReply()).toContain('รวม 600 ฿')
    expect(t.lastReply()).toContain('บี → เอ 300 ฿')
  })

  it('ลิงก์ in a group never links the PERSONAL group', async () => {
    const t = setup()
    // The sender also has a 1:1 chat with a PERSONAL group.
    await t.send(textEvent('ข้าว 60', USER))
    await t.send(textEvent('ลิงก์', groupSrc('U1')))
    const personal = [...t.groups.values()].find((g) => g.mode === 'PERSONAL')!
    const shared = [...t.groups.values()].find((g) => g.mode === 'SHARED')!
    expect(t.lastReply()).toContain(`${BASE}/groups/${shared.id}`)
    expect(t.lastReply()).not.toContain(personal.id)
  })

  it('join event → group help', async () => {
    const t = setup()
    await t.send({
      type: 'join',
      replyToken: 'rt',
      source: groupSrc(),
      timestamp: 0,
      mode: 'active',
      webhookEventId: 'j1',
      deliveryContext: { isRedelivery: false },
    } as webhook.Event)
    expect(t.lastReply()).toMatch(/^วิธีใช้ \(ในกลุ่ม\)/)
  })

  it('room sources behave like groups', async () => {
    const t = setup()
    await t.send(
      textEvent('-ข้าว 100', {
        type: 'room',
        roomId: 'R1',
        userId: 'U1',
      } as webhook.Source),
    )
    expect(t.entries).toHaveLength(1)
    expect(t.chats.has('R1')).toBe(true)
  })
})

describe('handleEvent: no-ops and guards', () => {
  it('ignores non-text messages and other event types', async () => {
    const t = setup()
    await t.send({
      ...(textEvent('x', USER) as webhook.MessageEvent),
      message: { type: 'sticker', id: 's', packageId: '1', stickerId: '1' },
    } as webhook.Event)
    await t.send({
      type: 'unfollow',
      source: USER,
      timestamp: 0,
      mode: 'active',
      webhookEventId: 'u1',
      deliveryContext: { isRedelivery: false },
    } as webhook.Event)
    expect(t.replies).toHaveLength(0)
    expect(t.chats.size).toBe(0)
  })

  it('never sends an empty reply', async () => {
    const t = setup()
    const replyText = jest.fn(async () => {})
    await handleEvent(textEvent('ข้าว 60', USER), {
      ...t.deps,
      client: { ...t.client, replyText },
    })
    expect(replyText).toHaveBeenCalledTimes(1)
    for (const call of replyText.mock.calls as unknown as [string, string][]) {
      expect(call[1].trim()).not.toBe('')
    }
    // Group with nothing to say (invalid-only, no digit) → no call at all.
    replyText.mockClear()
    await handleEvent(textEvent('- ร่ม', groupSrc('U1')), {
      ...t.deps,
      client: { ...t.client, replyText },
    })
    expect(replyText).not.toHaveBeenCalled()
  })

  it('lets store errors bubble up', async () => {
    const t = setup()
    t.store.createEntry = async () => {
      throw new Error('db down')
    }
    await expect(t.send(textEvent('ข้าว 60', USER))).rejects.toThrow('db down')
  })
})
