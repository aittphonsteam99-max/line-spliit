import { validateSignature, type webhook } from '@line/bot-sdk'
import { effectiveBaseUrl, env } from '../../../../lib/env'
import { createLineClient } from '../../../../lib/line/client'
import { handleEvent } from '../../../../lib/line/handler'
import { prismaLineStore } from '../../../../lib/line/store'

export const runtime = 'nodejs'

export async function POST(req: Request) {
  const secret = env.LINE_CHANNEL_SECRET
  const token = env.LINE_CHANNEL_ACCESS_TOKEN
  if (!secret || !token) return new Response(null, { status: 503 })

  const body = await req.text()
  const signature = req.headers.get('x-line-signature')
  if (!signature || !validateSignature(body, secret, signature))
    return new Response(null, { status: 401 })

  let events: webhook.Event[]
  try {
    const parsed = JSON.parse(body) as { events?: unknown } | null
    events = Array.isArray(parsed?.events)
      ? (parsed.events as webhook.Event[])
      : []
  } catch {
    return new Response(null, { status: 400 })
  }

  const deps = {
    store: prismaLineStore,
    client: createLineClient(token),
    baseUrl: effectiveBaseUrl,
    now: () => new Date(),
  }
  const results = await Promise.allSettled(
    events.map((event) => handleEvent(event, deps)),
  )
  // Always 200 once the signature is valid: commands are not idempotent, so
  // LINE must not redeliver on failure.
  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      console.error('LINE webhook handler failed', {
        type: events[i]?.type,
        webhookEventId: events[i]?.webhookEventId,
        error:
          result.reason instanceof Error ? result.reason.message : 'unknown',
      })
    }
  })
  return Response.json({ ok: true })
}
