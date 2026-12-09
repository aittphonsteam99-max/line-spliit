import { readFileSync } from 'fs'
import { join } from 'path'
import { locales } from '@/i18n/request'
import { getUserLocale } from '@/lib/locale'

let mockAcceptLanguage: string | undefined
let mockCookie: string | undefined

jest.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'NEXT_LOCALE' && mockCookie ? { value: mockCookie } : undefined,
  }),
  headers: async () =>
    new Headers(
      mockAcceptLanguage ? { 'accept-language': mockAcceptLanguage } : {},
    ),
}))

jest.mock('next-intl/server', () => ({ getRequestConfig: (fn: unknown) => fn }))

function loadMessages(name: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(process.cwd(), 'messages', `${name}.json`), 'utf8'),
  ) as Record<string, unknown>
}

function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return value !== null && typeof value === 'object'
      ? flattenKeys(value as Record<string, unknown>, path)
      : [path]
  })
}

describe('Thai locale', () => {
  it('is registered', () => {
    expect(locales).toContain('th-TH')
  })

  it('has exactly the same keys as en-US', () => {
    expect(flattenKeys(loadMessages('th-TH')).sort()).toEqual(
      flattenKeys(loadMessages('en-US')).sort(),
    )
  })

  it('keeps ICU placeholders and tags of en-US', () => {
    const en = loadMessages('en-US')
    const th = loadMessages('th-TH')
    const get = (o: any, p: string) =>
      p.split('.').reduce((acc, k) => acc?.[k], o) as string
    // select/plural branch bodies are translated, so only compare arguments
    const tokens = (s: string) =>
      (
        s
          .replace(/(over|other|one)\s*\{[^{}]*\}/g, '')
          .match(/<\/?\w+>|\{\w+\}/g) ?? []
      )
        .sort()
        .join('|')
    for (const key of flattenKeys(en)) {
      expect(tokens(get(th, key))).toBe(tokens(get(en, key)))
    }
  })

  it.each(['th', 'th-TH', 'th-TH,th;q=0.9,en;q=0.8'])(
    'resolves Accept-Language %s to th-TH',
    async (header) => {
      mockCookie = undefined
      mockAcceptLanguage = header
      expect(await getUserLocale()).toBe('th-TH')
    },
  )
})
