import type { getGroupExpenses } from '@/lib/api'
import { getBalances, getSuggestedReimbursements } from '@/lib/balances'
import { categoryLabelTh, ChatType, EntryKind } from './parse'

type Expense = NonNullable<Awaited<ReturnType<typeof getGroupExpenses>>>[number]

export type GroupLike = {
  id: string
  name: string
  mode: 'PERSONAL' | 'SHARED' | 'TRIP'
  participants: { id: string; name: string; active: boolean }[]
}

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000

export function formatBaht(minor: number): string {
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(minor)
  const whole = abs % 100 === 0
  const text = (abs / 100).toLocaleString('en-US', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })
  return `${sign}${text} ฿`
}

export function bangkokDay(now: Date): string {
  return new Date(now.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10)
}

export function bangkokToday(now: Date): Date {
  return new Date(`${bangkokDay(now)}T00:00:00.000Z`)
}

export function groupLink(baseUrl: string, groupId: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/groups/${groupId}`
}

export function where(group: GroupLike): string {
  if (group.mode === 'TRIP') return `ทริป${group.name}`
  if (group.mode === 'PERSONAL') return 'บันทึกส่วนตัว'
  return `กลุ่ม ${group.name}`
}

export function entrySavedText(p: {
  group: GroupLike
  entries: {
    kind: EntryKind
    title: string
    amountMinor: number
    splitCount: number
  }[]
  invalidLines: string[]
}): string {
  const lines: string[] = []
  for (const e of p.entries) {
    const icon = e.kind === 'INCOME' ? '💰' : '✅'
    const split = p.group.mode === 'PERSONAL' ? '' : ` · หาร ${e.splitCount} คน`
    lines.push(`${icon} ${e.title} ${formatBaht(e.amountMinor)}${split}`)
  }
  if (p.entries.length > 0) lines.push(`บันทึกใน${where(p.group)}`)
  if (p.invalidLines.length > 0) {
    lines.push(`⚠️ อ่านไม่ออก: ${p.invalidLines.join(', ')}`)
  }
  return lines.join('\n')
}

const dateStr = (e: Expense) => e.expenseDate.toISOString().slice(0, 10)

function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

const THAI_MONTHS = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
]

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${THAI_MONTHS[m - 1]} ${y + 543}`
}

// Reimbursements move money between people; they are not spending.
const notReimbursement = (e: Expense) => !e.isReimbursement

function sumExpense(rows: Expense[]): number {
  return rows
    .filter((e) => e.kind === 'EXPENSE' && notReimbursement(e))
    .reduce((s, e) => s + e.amount, 0)
}

export function personalSummaryText(
  expenses: Expense[],
  now: Date,
  period: 'current' | 'lastMonth',
  link: string,
): string {
  const today = bangkokDay(now)
  const thisMonth = today.slice(0, 7)
  const month = period === 'current' ? thisMonth : previousMonth(thisMonth)
  const inMonth = expenses.filter((e) => dateStr(e).startsWith(month))

  const income = inMonth
    .filter((e) => e.kind === 'INCOME')
    .reduce((s, e) => s - e.amount, 0)
  const expense = sumExpense(inMonth)

  const lines: string[] = [`📊 สรุป ${monthLabel(month)}`]
  if (period === 'current') {
    const todayExpense = sumExpense(
      expenses.filter((e) => dateStr(e) === today),
    )
    lines.push(`วันนี้ จ่าย ${formatBaht(todayExpense)}`)
  }
  lines.push(`รายรับ ${formatBaht(income)}`)
  lines.push(`รายจ่าย ${formatBaht(expense)}`)
  lines.push(`คงเหลือ ${formatBaht(income - expense)}`)

  const byCategory = new Map<number, number>()
  for (const e of inMonth) {
    if (e.kind !== 'EXPENSE' || e.isReimbursement) continue
    const id = e.category?.id ?? 0
    byCategory.set(id, (byCategory.get(id) ?? 0) + e.amount)
  }
  const top = [...byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
  if (top.length > 0) {
    lines.push('', 'หมวดที่จ่ายมากสุด')
    for (const [id, total] of top) {
      lines.push(`• ${categoryLabelTh(id)} ${formatBaht(total)}`)
    }
  }
  lines.push('', `ดูเพิ่มเติม: ${link}`)
  return lines.join('\n')
}

export function groupSummaryText(
  group: GroupLike,
  expenses: Expense[],
  link: string,
): string {
  // Spending (net of INCOME) excludes reimbursements; balances use all rows.
  const spending = expenses.filter(notReimbursement)
  const total = spending.reduce((s, e) => s + e.amount, 0)
  const names = new Map(group.participants.map((p) => [p.id, p.name]))
  const nameOf = (id: string) => names.get(id) ?? id
  const balances = getBalances(expenses)

  const lines: string[] = [
    `📊 ${group.mode === 'TRIP' ? 'ทริป' : ''}${group.name}`,
    `รวม ${formatBaht(total)}`,
  ]
  const paid = Object.entries(getBalances(spending)).filter(
    ([, b]) => b.paid !== 0,
  )
  if (paid.length > 0) {
    lines.push('', 'ใครจ่ายไปเท่าไหร่')
    for (const [id, b] of paid)
      lines.push(`• ${nameOf(id)} ${formatBaht(b.paid)}`)
  }
  const transfers = getSuggestedReimbursements(balances)
  if (transfers.length > 0) {
    lines.push('', 'โอนเคลียร์กัน')
    for (const t of transfers) {
      lines.push(`${nameOf(t.from)} → ${nameOf(t.to)} ${formatBaht(t.amount)}`)
    }
  } else if (expenses.length > 0) {
    lines.push('', 'ไม่มียอดต้องโอน')
  }
  lines.push('', `ดูเพิ่มเติม: ${link}`)
  return lines.join('\n')
}

export function recentText(expenses: Expense[]): string {
  if (expenses.length === 0) return 'ยังไม่มีรายการ'
  const lines = ['🧾 รายการล่าสุด']
  for (const e of expenses.slice(0, 10)) {
    const amount =
      e.kind === 'INCOME' ? `+${formatBaht(-e.amount)}` : formatBaht(e.amount)
    lines.push(`${dateStr(e).slice(5)} ${e.title} ${amount}`)
  }
  return lines.join('\n')
}

export function helpText(chatType: ChatType): string {
  if (chatType === 'user') {
    return [
      'วิธีใช้',
      '• ข้าว 60 → บันทึกรายจ่าย',
      '• +เงินเดือน 25000 → บันทึกรายรับ',
      '• สรุป / สรุป เดือนที่แล้ว',
      '• ล่าสุด → ดูรายการล่าสุด',
      '• ลบ → ลบรายการล่าสุด',
      '• ลิงก์ → ลิงก์ดูบนเว็บ',
    ].join('\n')
  }
  return [
    'วิธีใช้ (ในกลุ่ม)',
    '• -ข้าว 300 → รายจ่าย  |  +คืนเงิน 200 → รายรับ (ต้องมี - หรือ + นำหน้า)',
    '• -ข้าว 300 @แอน @บอส → หารเฉพาะคนที่แท็ก',
    '• @ฉัน → รวมตัวคุณเอง',
    '• /ทริป ชื่อ → เริ่มทริป',
    '• /เข้าร่วม  /ออก  /จบทริป',
    '• สรุป  ล่าสุด  ลบ  ลิงก์',
  ].join('\n')
}

export function deletedText(title: string, amountMinor: number): string {
  return `🗑️ ลบแล้ว: ${title} ${formatBaht(amountMinor)}`
}
