import { ProtocolError, type ServerExtension } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Job, Jobs } from './jobs.js'

export const tasksId = 'io.modelcontextprotocol/tasks'
const params = z.object({ taskId: z.string().uuid() })
const capabilities = z.object({
  'io.modelcontextprotocol/clientCapabilities': z.object({
    extensions: z.object({ [tasksId]: z.object({}) }),
  }),
})
function interval(j: Job) {
  return j.duration >= 60000 ? 10000 : 500
}
export function state(j: Job) {
  return {
    taskId: j.id,
    status: j.status,
    createdAt: new Date(j.created).toISOString(),
    lastUpdatedAt: new Date(j.updated).toISOString(),
    ttlMs: null,
    pollIntervalMs: interval(j),
    ...(j.status === 'failed' ? { error: { code: -32603, message: '模拟报告执行失败' } } : {}),
    ...(j.report ? { result: { resultType: 'complete', ...summary(j) } } : {}),
  }
}
export function summary(j: Job) {
  const uri = `report://shop/${j.id}`
  const result = {
    jobId: j.id,
    pollIntervalMs: interval(j),
    shopId: j.shop,
    status: j.status,
    ...(j.report ? { uri } : {}),
  }
  const content = [{ type: 'text' as const, text: JSON.stringify(result) }]
  return {
    structuredContent: result,
    content: j.report
      ? [
          ...content,
          { type: 'resource_link' as const, uri, name: '经营报告', mimeType: 'text/markdown' },
        ]
      : content,
  }
}
export function tasks(db: Jobs, user: string): ServerExtension {
  function lookup(id: string) {
    try {
      return db.get(user, id)
    } catch {
      throw new ProtocolError(-32602, '任务不存在或无权访问')
    }
  }
  return {
    id: tasksId,
    setup(ext) {
      ext.use('tools/call', async (req, ctx, next) => {
        const result = await next(req, ctx)
        if (
          req.params?.name !== 'generate_report' ||
          !capabilities.safeParse(ctx.mcpReq.envelope).success
        )
          return result
        const data = z.object({ jobId: z.string() }).safeParse(result.structuredContent)
        if (!data.success) return result
        const j = lookup(data.data.jobId)
        return j.status === 'working' ? { resultType: 'task', ...state(j) } : result
      })
      ext.setRequestHandler('tasks/get', { params }, ({ taskId }) => {
        const j = lookup(taskId)
        return state(j)
      })
      ext.setRequestHandler('tasks/cancel', { params }, ({ taskId }) => {
        lookup(taskId)
        db.cancel(user, taskId)
        return {}
      })
      ext.setRequestHandler(
        'tasks/update',
        { params: params.extend({ inputResponses: z.record(z.string(), z.unknown()) }) },
        ({ taskId }) => {
          lookup(taskId)
          // This example has no outstanding input requests.
          return {}
        },
      )
    },
  }
}
