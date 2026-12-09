import { categoryLabelTh, guessCategoryId } from './categories'

export type ChatType = 'user' | 'group' | 'room'
export type EntryKind = 'EXPENSE' | 'INCOME'
export type ParsedEntry = {
  kind: EntryKind
  title: string
  amountMinor: number
  mentionNames: string[]
  mentionSelf: boolean
}
export type Command =
  | { type: 'summary'; period: 'current' | 'lastMonth' }
  | { type: 'recent' }
  | { type: 'deleteLast' }
  | { type: 'link' }
  | { type: 'help' }
  | { type: 'tripStart'; name: string }
  | { type: 'tripEnd' }
  | { type: 'join' }
  | { type: 'leave' }
export type ParseResult =
  | { type: 'command'; command: Command }
  | { type: 'entries'; entries: ParsedEntry[]; invalidLines: string[] }
  | { type: 'ignore' } // group chatter
  | { type: 'unknown' } // 1:1 text we don't understand

export { guessCategoryId, categoryLabelTh }

const MAX_MINOR = 10_000_000_00

function normalizeDigits(s: string): string {
  return s.replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50))
}

/** Parses a numeric token into minor units (satang). Null if invalid. */
export function parseAmount(raw: string): number | null {
  const s = normalizeDigits(raw.trim())
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(s)) return null
  const [intPart, frac = ''] = s.replace(/,/g, '').split('.')
  const minor = Number(intPart) * 100 + Number(frac.padEnd(2, '0'))
  if (!Number.isFinite(minor) || minor <= 0 || minor > MAX_MINOR) return null
  return minor
}

const SIMPLE_COMMANDS: Record<string, Command> = {
  สรุป: { type: 'summary', period: 'current' },
  'สรุป เดือนที่แล้ว': { type: 'summary', period: 'lastMonth' },
  ล่าสุด: { type: 'recent' },
  ลบ: { type: 'deleteLast' },
  ลิงก์: { type: 'link' },
  วิธีใช้: { type: 'help' },
  '/จบทริป': { type: 'tripEnd' },
  '/เข้าร่วม': { type: 'join' },
  '/ออก': { type: 'leave' },
}

// <title> <amount>[ บาท|฿][ @name...]; amount is the last numeric token.
const LINE_RE =
  /^(.+?)\s+([0-9๐-๙][0-9๐-๙,]*(?:\.[0-9๐-๙]+)?)(?:\s*(?:บาท|฿))?\s*(@.*)?$/

function parseLine(body: string, kind: EntryKind): ParsedEntry | null {
  const m = LINE_RE.exec(body)
  if (!m) return null
  const title = m[1].trim()
  const amountMinor = parseAmount(m[2])
  if (!title || amountMinor === null) return null
  // Same bounds as the web form's title (2-200 chars).
  if (title.length < 2 || title.length > 200) return null
  // Reject emoticon-like titles (e.g. "_-"), doubled/mixed signs and mentions
  // written before the amount.
  if (!/[\p{L}\p{N}]/u.test(title)) return null
  if (title.includes('@')) return null
  if (/^[-+]/.test(title)) return null
  let mentionSelf = false
  const mentionNames: string[] = []
  if (m[3]) {
    for (const piece of m[3].split('@')) {
      const name = piece.trim()
      if (!name) continue
      if (name === 'ฉัน') mentionSelf = true
      else mentionNames.push(name)
    }
  }
  return { kind, title, amountMinor, mentionNames, mentionSelf }
}

export function parseMessage(text: string, chatType: ChatType): ParseResult {
  const trimmed = text.trim()
  const isUser = chatType === 'user'

  if (!/[\r\n]/.test(trimmed)) {
    const normalized = trimmed.replace(/\s+/g, ' ')
    const simple = SIMPLE_COMMANDS[normalized]
    if (simple) return { type: 'command', command: simple }
    const trip = /^\/ทริป(?: (.+))?$/.exec(normalized)
    if (trip) {
      if (trip[1]) {
        return {
          type: 'command',
          command: { type: 'tripStart', name: trip[1] },
        }
      }
      return { type: isUser ? 'unknown' : 'ignore' }
    }
  }

  const entries: ParsedEntry[] = []
  const invalidLines: string[] = []
  let sawCandidate = false

  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const first = line[0]
    const signed = first === '-' || first === '+'
    if (!signed && !isUser) continue
    sawCandidate = true
    const kind: EntryKind = first === '+' ? 'INCOME' : 'EXPENSE'
    const body = (signed ? line.slice(1) : line).trim()
    const entry = parseLine(body, kind)
    if (entry) entries.push(entry)
    else invalidLines.push(line)
  }

  if (!sawCandidate) return { type: isUser ? 'unknown' : 'ignore' }
  if (isUser && entries.length === 0) return { type: 'unknown' }
  return { type: 'entries', entries, invalidLines }
}
