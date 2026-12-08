import { parseAmount, parseMessage } from './parse'

describe('parseAmount', () => {
  it.each([
    ['60', 6000],
    ['45.50', 4550],
    ['1,200', 120000],
    ['๑๒๐๐', 120000],
    ['0', null],
    ['-5', null],
    ['1.234', null],
    ['10000001', null],
    ['1000000', 100000000],
    ['12,34', null],
  ])('%s -> %s', (raw, expected) => {
    expect(parseAmount(raw)).toBe(expected)
  })
})

const entry = (
  kind: 'EXPENSE' | 'INCOME',
  title: string,
  amountMinor: number,
  mentionNames: string[] = [],
  mentionSelf = false,
) => ({ kind, title, amountMinor, mentionNames, mentionSelf })

describe('parseMessage', () => {
  it('1:1 unsigned is an expense', () => {
    expect(parseMessage('ข้าว 60', 'user')).toEqual({
      type: 'entries',
      entries: [entry('EXPENSE', 'ข้าว', 6000)],
      invalidLines: [],
    })
  })
  it('group without sign is ignored', () => {
    expect(parseMessage('ข้าว 60', 'group')).toEqual({ type: 'ignore' })
    expect(parseMessage('เจอกันห้อง 302', 'group')).toEqual({ type: 'ignore' })
  })
  it('1:1 accepts chatter that looks like an entry', () => {
    expect(parseMessage('เจอกันห้อง 302', 'user')).toEqual({
      type: 'entries',
      entries: [entry('EXPENSE', 'เจอกันห้อง', 30200)],
      invalidLines: [],
    })
  })
  it('parses unit and sign', () => {
    expect(parseMessage('-ที่พัก 3000 บาท', 'group')).toMatchObject({
      entries: [entry('EXPENSE', 'ที่พัก', 300000)],
    })
    expect(parseMessage('+มัดจำคืน 500', 'group')).toMatchObject({
      entries: [entry('INCOME', 'มัดจำคืน', 50000)],
    })
    expect(parseMessage('-กาแฟ 50฿', 'room')).toMatchObject({
      entries: [entry('EXPENSE', 'กาแฟ', 5000)],
    })
  })
  it('title may contain digits', () => {
    expect(parseMessage('-7-11 120', 'group')).toMatchObject({
      entries: [entry('EXPENSE', '7-11', 12000)],
    })
  })
  it('parses mentions', () => {
    expect(parseMessage('-ข้าว 600 @เอ @บี @ฉัน', 'group')).toEqual({
      type: 'entries',
      entries: [entry('EXPENSE', 'ข้าว', 60000, ['เอ', 'บี'], true)],
      invalidLines: [],
    })
  })
  it('mention names may contain spaces', () => {
    expect(parseMessage('-ข้าว 600 บาท @Som Chai @ฉัน', 'group')).toMatchObject(
      {
        entries: [entry('EXPENSE', 'ข้าว', 60000, ['Som Chai'], true)],
      },
    )
  })
  it('collects invalid signed lines and skips chatter in groups', () => {
    expect(parseMessage('-ข้าว 60\nคุยเล่น\n-อะไร', 'group')).toEqual({
      type: 'entries',
      entries: [entry('EXPENSE', 'ข้าว', 6000)],
      invalidLines: ['-อะไร'],
    })
  })
  it('signed lines all invalid -> entries with none', () => {
    expect(parseMessage('-อะไร', 'group')).toEqual({
      type: 'entries',
      entries: [],
      invalidLines: ['-อะไร'],
    })
  })
  it('rejects trailing junk after amount', () => {
    expect(parseMessage('-ข้าว 60 อร่อย', 'group')).toMatchObject({
      entries: [],
      invalidLines: ['-ข้าว 60 อร่อย'],
    })
  })
  it('rejects titles shorter than 2 or longer than 200 chars', () => {
    expect(parseMessage('-A 50', 'group')).toEqual({
      type: 'entries',
      entries: [],
      invalidLines: ['-A 50'],
    })
    const long = 'ก'.repeat(201)
    expect(parseMessage(`-${long} 50`, 'group')).toEqual({
      type: 'entries',
      entries: [],
      invalidLines: [`-${long} 50`],
    })
    expect(parseMessage(`-${'ก'.repeat(200)} 50`, 'group')).toMatchObject({
      entries: [entry('EXPENSE', 'ก'.repeat(200), 5000)],
    })
    expect(parseMessage('-ชา 50', 'group')).toMatchObject({
      entries: [entry('EXPENSE', 'ชา', 5000)],
    })
  })

  it('1:1 unknown text', () => {
    expect(parseMessage('สวัสดี', 'user')).toEqual({ type: 'unknown' })
  })
  it('tolerates extra whitespace', () => {
    expect(parseMessage('  -ข้าว    60  ', 'group')).toMatchObject({
      entries: [entry('EXPENSE', 'ข้าว', 6000)],
    })
  })

  it.each([
    '-_- 555',
    '-.- 555',
    '--ข้าว 60',
    '+-ข้าว 60',
    '-ข้าว @เอ 60',
    '+60',
  ])('rejects %s as invalid', (line) => {
    expect(parseMessage(line, 'group')).toEqual({
      type: 'entries',
      entries: [],
      invalidLines: [line],
    })
  })
  it('parses Thai digits with decimals', () => {
    expect(parseMessage('ข้าว ๖๐.๕๐', 'user')).toMatchObject({
      entries: [entry('EXPENSE', 'ข้าว', 6050)],
    })
  })
  it('handles CRLF between lines', () => {
    expect(parseMessage('-ข้าว 60\r\n+เงิน 10', 'group')).toEqual({
      type: 'entries',
      entries: [entry('EXPENSE', 'ข้าว', 6000), entry('INCOME', 'เงิน', 1000)],
      invalidLines: [],
    })
  })
  it('room behaves like group', () => {
    expect(parseMessage('-ข้าว 60', 'room')).toMatchObject({
      entries: [entry('EXPENSE', 'ข้าว', 6000)],
    })
    expect(parseMessage('ข้าว 60', 'room')).toEqual({ type: 'ignore' })
    expect(parseMessage('/ทริป', 'room')).toEqual({ type: 'ignore' })
  })

  describe('commands', () => {
    const cmd = (command: object) => ({ type: 'command', command })
    it.each([
      ['สรุป', cmd({ type: 'summary', period: 'current' })],
      ['สรุป เดือนที่แล้ว', cmd({ type: 'summary', period: 'lastMonth' })],
      ['  สรุป   เดือนที่แล้ว ', cmd({ type: 'summary', period: 'lastMonth' })],
      ['ล่าสุด', cmd({ type: 'recent' })],
      ['ลบ', cmd({ type: 'deleteLast' })],
      ['ลิงก์', cmd({ type: 'link' })],
      ['วิธีใช้', cmd({ type: 'help' })],
      ['/ทริป เชียงใหม่', cmd({ type: 'tripStart', name: 'เชียงใหม่' })],
      ['/จบทริป', cmd({ type: 'tripEnd' })],
      ['/เข้าร่วม', cmd({ type: 'join' })],
      ['/ออก', cmd({ type: 'leave' })],
    ])('%s', (text, expected) => {
      expect(parseMessage(text, 'group')).toEqual(expected)
      expect(parseMessage(text, 'user')).toEqual(expected)
    })
    it('/ทริป without a name', () => {
      expect(parseMessage('/ทริป', 'group')).toEqual({ type: 'ignore' })
      expect(parseMessage('/ทริป', 'user')).toEqual({ type: 'unknown' })
    })
  })
})
