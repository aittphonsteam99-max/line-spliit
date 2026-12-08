import {
  bangkokDay,
  bangkokToday,
  deletedText,
  entrySavedText,
  formatBaht,
  GroupLike,
  groupLink,
  groupSummaryText,
  helpText,
  personalSummaryText,
  recentText,
} from './format'

type Row = Parameters<typeof recentText>[0][number]

const NOW = new Date('2026-12-09T05:00:00Z')

function row(p: {
  id?: string
  title?: string
  amount: number
  kind?: 'EXPENSE' | 'INCOME'
  date: string
  paidBy?: string
  paidFor?: string[]
  categoryId?: number
}): Row {
  const paidFor = p.paidFor ?? ['a']
  return {
    id: p.id ?? Math.random().toString(),
    title: p.title ?? 'x',
    amount: p.amount,
    kind: p.kind ?? 'EXPENSE',
    expenseDate: new Date(`${p.date}T00:00:00.000Z`),
    createdAt: new Date(),
    isReimbursement: false,
    splitMode: 'EVENLY',
    category: { id: p.categoryId ?? 0, grouping: 'g', name: 'n' },
    paidBy: { id: p.paidBy ?? 'a', name: p.paidBy ?? 'a' },
    paidFor: paidFor.map((id) => ({
      participant: { id, name: id },
      shares: 1,
    })),
  } as unknown as Row
}

const trip: GroupLike = {
  id: 'g1',
  name: 'เชียงใหม่',
  mode: 'TRIP',
  participants: [
    { id: 'a', name: 'A', active: true },
    { id: 'b', name: 'B', active: true },
  ],
}

describe('formatBaht', () => {
  it('formats whole and fractional baht', () => {
    expect(formatBaht(300000)).toBe('3,000 ฿')
    expect(formatBaht(4550)).toBe('45.50 ฿')
    expect(formatBaht(-4550)).toBe('-45.50 ฿')
    expect(formatBaht(0)).toBe('0 ฿')
  })
})

describe('bangkok dates', () => {
  it('rolls over at UTC+7', () => {
    expect(bangkokDay(new Date('2026-12-09T18:30:00Z'))).toBe('2026-12-10')
    expect(bangkokToday(new Date('2026-12-09T18:30:00Z')).toISOString()).toBe(
      '2026-12-10T00:00:00.000Z',
    )
  })
})

describe('groupLink', () => {
  it('builds the group url', () => {
    expect(groupLink('https://x.app', 'g1')).toBe('https://x.app/groups/g1')
  })
})

describe('entrySavedText', () => {
  it('states group and split count', () => {
    const t = entrySavedText({
      group: trip,
      entries: [
        {
          kind: 'EXPENSE',
          title: 'ที่พัก',
          amountMinor: 300000,
          splitCount: 4,
        },
      ],
      invalidLines: [],
    })
    expect(t).toContain('✅ ที่พัก 3,000 ฿')
    expect(t).toContain('ทริปเชียงใหม่')
    expect(t).toContain('หาร 4 คน')
  })
  it('reports unreadable lines', () => {
    const t = entrySavedText({
      group: trip,
      entries: [],
      invalidLines: ['-อะไร'],
    })
    expect(t).toContain('อ่านไม่ออก: -อะไร')
  })
})

describe('personalSummaryText', () => {
  const expenses = [
    row({ amount: 6000, date: '2026-12-09', categoryId: 8 }),
    row({ amount: -2500000, kind: 'INCOME', date: '2026-12-01' }),
    row({ amount: 999, date: '2026-11-20' }),
  ]
  it('summarises current month', () => {
    const t = personalSummaryText(expenses, NOW, 'current', 'https://l')
    expect(t).toContain('วันนี้')
    expect(t).toContain('60 ฿')
    expect(t).toContain('รายรับ 25,000 ฿')
    expect(t).toContain('คงเหลือ 24,940 ฿')
    expect(t).not.toContain('9.99')
    expect(t).toContain('https://l')
  })
  it('summarises last month', () => {
    const t = personalSummaryText(expenses, NOW, 'lastMonth', 'https://l')
    expect(t).toContain('9.99 ฿')
    expect(t).not.toContain('วันนี้')
  })
})

describe('groupSummaryText', () => {
  const base = [
    row({ amount: 4000, date: '2026-12-01', paidBy: 'a', paidFor: ['a', 'b'] }),
    row({ amount: 1000, date: '2026-12-02', paidBy: 'b', paidFor: ['a', 'b'] }),
  ]
  it('shows total and transfers', () => {
    const t = groupSummaryText(trip, base, 'https://l')
    expect(t).toContain('รวม 50 ฿')
    expect(t).toContain('B → A 15 ฿')
    expect(t).toContain('เชียงใหม่')
    expect(t).toContain('https://l')
  })
  it('net of refunds', () => {
    const refund = row({
      amount: -2000,
      kind: 'INCOME',
      date: '2026-12-03',
      paidBy: 'a',
      paidFor: ['a', 'b'],
    })
    expect(groupSummaryText(trip, [...base, refund], 'l')).toContain('รวม 30 ฿')
  })
})

describe('recentText / helpText / deletedText', () => {
  it('limits to 10', () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      row({ title: `t${i}`, amount: 100, date: '2026-12-01' }),
    )
    const lines = recentText(rows)
      .split('\n')
      .filter((l) => l.includes('t'))
    expect(lines.length).toBe(10)
  })
  it('handles empty', () => {
    expect(recentText([])).toContain('ยังไม่มี')
  })
  it('help differs by chat type', () => {
    expect(helpText('user')).toContain('+เงินเดือน 25000')
    expect(helpText('group')).toContain('/จบทริป')
    expect(helpText('group')).toContain('@ฉัน')
  })
  it('deleted', () => {
    expect(deletedText('ข้าว', 6000)).toContain('ข้าว 60 ฿')
  })
})
