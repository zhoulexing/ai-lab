import { z } from 'zod'

export const maxRetriesSchema = z.number().int().min(0).max(10)

// 这份定义只描述跨进程的数据。回调、密钥和 AbortSignal 都留在各自的进程。
export const optionSchema = z.strictObject({
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  systemPrompt: z.string().optional(),
  allowedTools: z.array(z.string().trim().min(1)).optional(),
  disabledTools: z.array(z.string().trim().min(1)).optional(),
  maxRetries: maxRetriesSchema.optional(),
  maxTurns: z.number().int().positive().optional(),
  resume: z.uuid().optional(),
  persistSession: z.boolean().optional(),
})
export type RuntimeOptions = z.infer<typeof optionSchema>

export const inputSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('user'),
    prompt: z.string().trim().min(1),
    options: optionSchema.optional(),
  }),
  z.strictObject({ type: z.literal('interrupt') }),
])
export type InputMessage = z.infer<typeof inputSchema>

const tool = { name: z.string(), toolCallId: z.string() }
const usage = z.object({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  totalTokens: z.number(),
})

export const messageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('system'),
    sessionId: z.uuid(),
    provider: z.string(),
    model: z.string(),
    tools: z.array(z.string()),
  }),
  z.object({
    type: z.literal('retry'),
    retry: z.number().int().positive(),
    maxRetries: maxRetriesSchema,
    delayMs: z.number().int().nonnegative(),
    error: z.string(),
  }),
  z.object({ type: z.literal('assistant'), content: z.string() }),
  z.object({ type: z.literal('tool_use'), ...tool, input: z.record(z.string(), z.unknown()) }),
  z.object({
    type: z.literal('tool_result'),
    ...tool,
    content: z.string(),
    status: z.enum(['ok', 'error', 'aborted']),
  }),
  z.object({
    type: z.literal('result'),
    sessionId: z.uuid(),
    result: z.string(),
    status: z.enum(['completed', 'failed', 'truncated', 'step_limit', 'aborted']),
    steps: z.number(),
    usage,
    error: z.string().optional(),
    modelError: z
      .object({
        provider: z.string(),
        model: z.string(),
        attempts: z.number().int().positive(),
        status: z.number().int().optional(),
        requestId: z.string().optional(),
        message: z.string(),
      })
      .optional(),
  }),
  z.object({ type: z.literal('error'), error: z.string() }),
])
export type SDKMessage = z.infer<typeof messageSchema>
export type ResultMessage = Extract<SDKMessage, { type: 'result' }>
export type Send = (message: SDKMessage) => void
