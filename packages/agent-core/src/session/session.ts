import type { Message } from '@earendil-works/pi-ai'
import type { AgentConfig } from '../agent/config.js'
import { createEmitter } from '../event/stream.js'
import type { AgentEvent } from '../event/types.js'
import { runLoop } from '../loop/loop.js'
import type { RunResult } from '../loop/result.js'
import { userMessage } from './message.js'

export interface RunOptions {
  signal?: AbortSignal
  onEvent?: (event: AgentEvent) => void
}

export function createSession(config: AgentConfig, initial: Message[] = []) {
  let history = structuredClone(initial)
  let busy = false

  async function run(input: string, options: RunOptions = {}): Promise<RunResult> {
    if (busy) throw new Error('当前会话正在运行')
    const signal = options.signal ?? new AbortController().signal
    const emit = createEmitter(options.onEvent)
    const messages = [...history, userMessage(input)]
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }

    busy = true
    try {
      emit({ type: 'run_start' })
      const result = await runLoop({ config, messages, signal, emit, usage })

      // 取消或失败的轮次可能缺少工具结果，不能带进下一次请求。
      if (result.status === 'completed') history = messages
      emit({ type: 'run_end', status: result.status })
      return result
    } finally {
      busy = false
    }
  }

  return { run, snapshot: () => structuredClone(history) }
}
