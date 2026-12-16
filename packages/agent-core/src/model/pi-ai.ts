import { setTimeout as sleep } from 'node:timers/promises'
import type { AssistantMessage, Context, ProviderResponse } from '@earendil-works/pi-ai'
import type { AgentConfig } from '../agent/config.js'
import type { Emit } from '../event/types.js'
import { withCancellation } from '../loop/cancellation.js'
import { addUsage, type RunUsage } from '../loop/result.js'
import { describeFailure, ModelRequestError } from './error.js'
import { retryDelay } from './retry.js'

export async function callModel(
  config: AgentConfig,
  context: Context,
  signal: AbortSignal,
  emit: Emit,
  usage: RunUsage,
): Promise<AssistantMessage> {
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted()
    let response: ProviderResponse | undefined
    let outputStarted = false
    let reply: AssistantMessage | undefined
    let raw: string
    try {
      reply = await withCancellation(signal, async () => {
        // 重试只由 Core 控制，避免和服务商 SDK 的内部重试叠加。
        const stream = config.models.stream(config.model, context, {
          signal,
          maxRetries: 0,
          onResponse(value) {
            response = value
          },
        })
        for await (const event of stream) {
          signal.throwIfAborted()
          if (event.type === 'text_delta' && event.delta) {
            outputStarted = true
            emit({ type: 'text_delta', delta: event.delta })
          }
        }
        return stream.result()
      })
      raw = reply.errorMessage ?? ''
    } catch (error) {
      signal.throwIfAborted()
      raw = error instanceof Error ? error.message : '模型连接异常'
    }

    if (reply) addUsage(usage, reply.usage)
    emit({
      type: 'model_end',
      reason: reply?.stopReason ?? 'error',
      tokens: reply?.usage.totalTokens ?? 0,
      cost: reply?.usage.cost.total ?? 0,
    })
    signal.throwIfAborted()
    if (reply && reply.stopReason !== 'error') return reply

    const details = await withCancellation(signal, () =>
      describeFailure(config, raw, response, attempt),
    )
    const failure = new ModelRequestError(details)
    // 已交付的增量不能撤回。只重试当前模型请求，已执行的工具不会重放。
    if (outputStarted || attempt > config.maxRetries) throw failure
    const delayMs = retryDelay(attempt, details.status, raw, response, reply)
    if (delayMs === undefined) throw failure

    emit({
      type: 'model_retry',
      retry: attempt,
      maxRetries: config.maxRetries,
      delayMs,
      error: failure.message,
    })
    await sleep(delayMs, undefined, { signal })
  }
}
