/**
 * @jest-environment node
 */
import { createHmac } from 'node:crypto'
import { POST } from '@/app/api/line/webhook/route'
import { env as mockEnv } from '@/lib/env'
import { createLineClient } from '@/lib/line/client'
import { prismaLineStore } from '@/lib/line/store'

const mockHandleEvent = jest.fn()
const mockClient = { replyText: jest.fn(), getDisplayName: jest.fn() }

jest.mock('@/lib/env', () => ({
  env: {} as Record<string, string | undefined>,
  effectiveBaseUrl: 'https://example.test',
}))
jest.mock('@/lib/line/handler', () => ({
  handleEvent: (...args: unknown[]) => mockHandleEvent(...args),
}))
jest.mock('@/lib/line/store', () => ({ prismaLineStore: { fake: 'store' } }))
jest.mock('@/lib/line/client', () => ({
  createLineClient: jest.fn(() => mockClient),
}))

const SECRET = 'test-secret'

function sign(body: string, secret = SECRET) {
  return createHmac('sha256', secret).update(body).digest('base64')
}

function makeReq(body: string, signature?: string) {
  const headers: Record<string, string> = {}
  if (signature !== undefined) headers['x-line-signature'] = signature
  return new Request('http://localhost/api/line/webhook', {
    method: 'POST',
    body,
    headers,
  })
}

const twoEvents = JSON.stringify({
  events: [
    { type: 'message', webhookEventId: 'e1' },
    { type: 'message', webhookEventId: 'e2' },
  ],
})

beforeEach(() => {
  mockHandleEvent.mockReset().mockResolvedValue(undefined)
  mockEnv.LINE_CHANNEL_SECRET = SECRET
  mockEnv.LINE_CHANNEL_ACCESS_TOKEN = 'token'
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/line/webhook', () => {
  it('returns 503 when the secret is missing', async () => {
    mockEnv.LINE_CHANNEL_SECRET = undefined
    const res = await POST(makeReq(twoEvents, sign(twoEvents)))
    expect(res.status).toBe(503)
  })

  it('returns 503 when the secret is blank', async () => {
    mockEnv.LINE_CHANNEL_SECRET = ''
    const res = await POST(makeReq(twoEvents, sign(twoEvents)))
    expect(res.status).toBe(503)
  })

  it('returns 503 when the access token is missing', async () => {
    mockEnv.LINE_CHANNEL_ACCESS_TOKEN = ''
    const res = await POST(makeReq(twoEvents, sign(twoEvents)))
    expect(res.status).toBe(503)
  })

  it('returns 401 for a wrong signature', async () => {
    const res = await POST(makeReq(twoEvents, sign(twoEvents, 'other')))
    expect(res.status).toBe(401)
    expect(mockHandleEvent).not.toHaveBeenCalled()
  })

  it('returns 401 for a missing signature', async () => {
    const res = await POST(makeReq(twoEvents))
    expect(res.status).toBe(401)
    expect(mockHandleEvent).not.toHaveBeenCalled()
  })

  it('handles every event for a valid signature', async () => {
    const res = await POST(makeReq(twoEvents, sign(twoEvents)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(mockHandleEvent).toHaveBeenCalledTimes(2)
  })

  it('wires the handler deps', async () => {
    await POST(makeReq(twoEvents, sign(twoEvents)))
    expect(createLineClient).toHaveBeenCalledWith('token')
    const [event, deps] = mockHandleEvent.mock.calls[0]
    expect(event).toEqual({ type: 'message', webhookEventId: 'e1' })
    expect(deps).toMatchObject({
      baseUrl: 'https://example.test',
      store: prismaLineStore,
      client: mockClient,
    })
    expect(deps.now()).toBeInstanceOf(Date)
  })

  it('still returns 200 when a handler rejects, logging no message text', async () => {
    const err = Object.assign(new Error('secret user text'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
    })
    mockHandleEvent.mockRejectedValueOnce(err)
    const res = await POST(makeReq(twoEvents, sign(twoEvents)))
    expect(res.status).toBe(200)
    expect(mockHandleEvent).toHaveBeenCalledTimes(2)
    expect(console.error).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledWith('LINE webhook handler failed', {
      type: 'message',
      webhookEventId: 'e1',
      error: 'PrismaClientKnownRequestError',
      code: 'P2002',
    })
  })

  it('logs a non-Error rejection as unknown', async () => {
    mockHandleEvent.mockRejectedValueOnce('nope')
    await POST(makeReq(twoEvents, sign(twoEvents)))
    expect(console.error).toHaveBeenCalledWith('LINE webhook handler failed', {
      type: 'message',
      webhookEventId: 'e1',
      error: 'unknown',
    })
  })

  it('runs events of one chat in order and other chats concurrently', async () => {
    const log: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    mockHandleEvent.mockImplementation(
      async (ev: { webhookEventId: string }) => {
        log.push(`start ${ev.webhookEventId}`)
        if (ev.webhookEventId === 'add') await gate
        log.push(`end ${ev.webhookEventId}`)
      },
    )
    const g1 = { type: 'group', groupId: 'G1', userId: 'U1' }
    const body = JSON.stringify({
      events: [
        {
          type: 'message',
          webhookEventId: 'add',
          source: g1,
          message: { type: 'text', text: '-ข้าว 100' },
        },
        {
          type: 'message',
          webhookEventId: 'del',
          source: g1,
          message: { type: 'text', text: 'ลบ' },
        },
        {
          type: 'message',
          webhookEventId: 'other',
          source: { type: 'user', userId: 'U9' },
        },
      ],
    })
    const done = POST(makeReq(body, sign(body)))
    await new Promise((r) => setTimeout(r, 10))
    // "ลบ" waits for "-ข้าว 100"; the other chat is not blocked.
    expect(log).toEqual(['start add', 'start other', 'end other'])
    release()
    await done
    expect(log).toEqual([
      'start add',
      'start other',
      'end other',
      'end add',
      'start del',
      'end del',
    ])
  })

  it('a failed event does not stop later events of the same chat', async () => {
    mockHandleEvent.mockRejectedValueOnce(new Error('x'))
    const src = { type: 'user', userId: 'U1' }
    const body = JSON.stringify({
      events: [
        { type: 'message', webhookEventId: 'a', source: src },
        { type: 'message', webhookEventId: 'b', source: src },
      ],
    })
    const res = await POST(makeReq(body, sign(body)))
    expect(res.status).toBe(200)
    expect(mockHandleEvent).toHaveBeenCalledTimes(2)
  })

  it('returns 200 for an empty events array (LINE Verify)', async () => {
    const body = JSON.stringify({ destination: 'U1', events: [] })
    const res = await POST(makeReq(body, sign(body)))
    expect(res.status).toBe(200)
    expect(mockHandleEvent).not.toHaveBeenCalled()
  })

  it('returns 400 for invalid JSON with a valid signature', async () => {
    const body = '{not json'
    const res = await POST(makeReq(body, sign(body)))
    expect(res.status).toBe(400)
    expect(mockHandleEvent).not.toHaveBeenCalled()
  })
})
