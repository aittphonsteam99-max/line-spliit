/**
 * @jest-environment node
 */
import { createHmac } from 'node:crypto'
import { env as mockEnv } from '../../../../lib/env'
import { POST } from './route'

const mockHandleEvent = jest.fn()

jest.mock('../../../../lib/env', () => ({
  env: {} as Record<string, string | undefined>,
  effectiveBaseUrl: 'https://example.test',
}))
jest.mock('../../../../lib/line/handler', () => ({
  handleEvent: (...args: unknown[]) => mockHandleEvent(...args),
}))
jest.mock('../../../../lib/line/store', () => ({ prismaLineStore: {} }))
jest.mock('../../../../lib/line/client', () => ({
  createLineClient: jest.fn(() => ({})),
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

  it('still returns 200 when a handler rejects', async () => {
    mockHandleEvent.mockRejectedValueOnce(new Error('boom'))
    const res = await POST(makeReq(twoEvents, sign(twoEvents)))
    expect(res.status).toBe(200)
    expect(mockHandleEvent).toHaveBeenCalledTimes(2)
    expect(console.error).toHaveBeenCalledTimes(1)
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
