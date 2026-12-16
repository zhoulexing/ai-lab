import type { AgentEvent, Emit } from './types.js'

export function createEmitter(onEvent?: (event: AgentEvent) => void): Emit {
  const runId = crypto.randomUUID()
  const start = performance.now()
  let step = 0
  let ended = false

  return (event) => {
    if (ended || !onEvent) return
    if (event.type === 'step_start') step++
    if (event.type === 'run_end') ended = true

    const elapsedMs = Math.round(performance.now() - start)
    try {
      onEvent({ ...event, runId, step, elapsedMs })
    } catch {
      // 观察者的异常不能打断工具调用或改变会话提交结果。
      console.warn('Agent 事件回调执行失败，已停止本轮通知。')
      ended = true
    }
  }
}
