import { z } from 'zod'
import type { Job, Jobs } from './jobs.js'
import { state, tasksId } from './tasks.js'

const version = '2026-07-28'
const listen = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number().int()]),
  method: z.literal('subscriptions/listen'),
  params: z.object({
    _meta: z.object({
      'io.modelcontextprotocol/protocolVersion': z.literal(version),
      'io.modelcontextprotocol/clientInfo': z.object({ name: z.string(), version: z.string() }),
      'io.modelcontextprotocol/clientCapabilities': z.object({
        extensions: z.record(z.string(), z.unknown()).optional(),
      }),
    }),
    notifications: z.object({ taskIds: z.array(z.string().uuid()).min(1).max(64) }),
  }),
})
// The SDK's built-in listen bus covers core tools/resources/prompts only.
// Handle the Tasks extension filter on the same authenticated POST /mcp.
export function subscriptions(db: Jobs) {
  const open = new Set<() => void>()
  function stream(req: Request, body: unknown, user: string, valid: () => boolean) {
    const parsed = listen.safeParse(body)
    const error = (code: number, message: string, data?: unknown) =>
      Response.json(
        { jsonrpc: '2.0', id: parsed.data?.id ?? null, error: { code, message, data } },
        { status: 400 },
      )
    if (
      !parsed.success ||
      req.headers.get('Mcp-Method') !== 'subscriptions/listen' ||
      req.headers.get('MCP-Protocol-Version') !== version ||
      !req.headers.get('Accept')?.includes('text/event-stream') ||
      !req.headers.get('Content-Type')?.includes('application/json')
    )
      return error(-32602, '无效的任务订阅或请求头')
    const { id, params } = parsed.data
    if (
      !z
        .object({})
        .safeParse(params._meta['io.modelcontextprotocol/clientCapabilities'].extensions?.[tasksId])
        .success
    )
      return error(-32021, '需要声明 Tasks 扩展', {
        requiredCapabilities: { extensions: { [tasksId]: {} } },
      })
    const ids = new Set(params.notifications.taskIds)
    let snapshot: Job[]
    try {
      snapshot = [...ids].map((key) => db.get(user, key))
    } catch {
      return error(-32602, '任务不存在或无权访问')
    }
    if (open.size >= 64) return error(-32603, '订阅已满')
    const encoder = new TextEncoder()
    let stop: () => void
    let cancelled = false
    const events = new ReadableStream<Uint8Array>({
      start(controller) {
        const _meta = { 'io.modelcontextprotocol/subscriptionId': id }
        function send(data: string) {
          if (!open.has(stop)) return
          if (!valid() || (controller.desiredSize ?? 0) < -80) {
            stop()
            return
          }
          controller.enqueue(encoder.encode(data))
        }
        function notify(method: string, fields: object) {
          send(
            `data: ${JSON.stringify({ jsonrpc: '2.0', method, params: { _meta, ...fields } })}\n\n`,
          )
        }
        function publish(owner: string, job: Job) {
          if (owner === user && ids.has(job.id)) notify('notifications/tasks', state(job))
        }
        const unsubscribe = db.subscribe(publish)
        const heartbeat = setInterval(() => send(': heartbeat\n\n'), 10000)
        heartbeat.unref()
        stop = () => {
          if (!open.delete(stop)) return
          unsubscribe()
          clearInterval(heartbeat)
          req.signal.removeEventListener('abort', stop)
          if (!cancelled) controller.close()
        }
        open.add(stop)
        req.signal.addEventListener('abort', stop, { once: true })
        if (req.signal.aborted) return stop()
        notify('notifications/subscriptions/acknowledged', { notifications: { taskIds: [...ids] } })
        // Replay current state after acknowledging. This also covers fast completions.
        for (const j of snapshot) publish(user, j)
      },
      cancel() {
        cancelled = true
        stop()
      },
    })
    return new Response(events, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      },
    })
  }
  return {
    stream,
    close() {
      for (const stop of open) stop()
    },
  }
}
