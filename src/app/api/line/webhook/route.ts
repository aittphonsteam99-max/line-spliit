import { effectiveBaseUrl, env } from '@/lib/env'
import { createLineClient } from '@/lib/line/client'
import { handleEvent } from '@/lib/line/handler'
import { prismaLineStore } from '@/lib/line/store'
import { validateSignature, type webhook } from '@line/bot-sdk'

export const runtime = 'nodejs'

function chatKey(event: webhook.Event, index: number): string {
  const s = event.source
  if (s?.type === 'group') return `group:${s.groupId}`
  if (s?.type === 'room') return `room:${s.roomId}`
  if (s?.type === 'user' && s.userId) return `user:${s.userId}`
  return `event:${index}` // no chat: runs on its own
}

/** Never logs message text: only the error's name and Prisma code. */
function describeError(reason: unknown) {
  if (!(reason instanceof Error)) return { error: 'unknown' }
  const code = (reason as { code?: unknown }).code
  return typeof code === 'string'
    ? { error: reason.name, code }
    : { error: reason.name }
}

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
  // Events of one chat run in arrival order (e.g. "-ข้าว 100" then "ลบ");
  // different chats run concurrently.
  const chains = new Map<string, Promise<unknown>>()
  const results = events.map((event, i) => {
    const key = chatKey(event, i)
    const run = (chains.get(key) ?? Promise.resolve()).then(() =>
      handleEvent(event, deps),
    )
    // A failure must not stop the chat's later events.
    chains.set(
      key,
      run.catch(() => undefined),
    )
    return run
  })
  const settled = await Promise.allSettled(results)
  // Always 200 once the signature is valid: commands are not idempotent, so
  // LINE must not redeliver on failure.
  settled.forEach((result, i) => {
    if (result.status === 'rejected') {
      console.error('LINE webhook handler failed', {
        type: events[i]?.type,
        webhookEventId: events[i]?.webhookEventId,
        ...describeError(result.reason),
      })
    }
  })
  return Response.json({ ok: true })
}
