import { optionSchema, type RuntimeOptions } from '@ai-lab/agent-cli/protocol'
import { startProcess } from './process.js'
import type { HarnessOption, SDKMessage } from './types.js'

/** 一个客户端独占一个 CLI 进程和一个会话，同一时刻只运行一轮。 */
export class AgentClient {
  private readonly options: RuntimeOptions
  private readonly cwd: string | undefined
  private readonly signal: AbortSignal | undefined
  private child?: ReturnType<typeof startProcess>
  private busy = false
  private closed = false
  private closing?: Promise<void>

  constructor(options: HarnessOption = {}) {
    const { cwd, signal, ...runtime } = options
    this.cwd = cwd
    this.signal = signal
    this.options = optionSchema.parse(runtime)
  }

  async *query(prompt: string, signal = this.signal): AsyncGenerator<SDKMessage> {
    if (this.closed) throw new Error('AgentClient 已关闭。')
    if (this.busy) throw new Error('当前会话正在运行。')
    if (!prompt.trim()) throw new Error('问题不能为空。')
    signal?.throwIfAborted()

    const first = !this.child
    this.child ??= startProcess(this.cwd)
    const child = this.child
    const interrupt = () => this.interrupt()
    this.busy = true
    let finished = false
    try {
      child.write({ type: 'user', prompt, options: first ? this.options : undefined })
      signal?.addEventListener('abort', interrupt, { once: true })

      while (true) {
        const message = await child.read()
        if (message.type === 'error') throw new Error(message.error)
        if (message.type === 'result') {
          finished = true
          yield message
          return
        }
        yield message
      }
    } finally {
      signal?.removeEventListener('abort', interrupt)
      // 消费者提前退出时关闭管道，防止上一轮未读事件流入下一轮。
      if (!finished) await this.close()
      this.busy = false
    }
  }

  interrupt() {
    if (!this.busy || this.closed) return
    try {
      this.child?.write({ type: 'interrupt' })
    } catch {
      // 子进程异常退出由正在等待的 read() 报告。
    }
  }

  async close() {
    if (this.closed) return this.closing
    this.interrupt()
    this.closed = true
    if (!this.child) return
    this.closing = this.child.close()
    return this.closing
  }

  async [Symbol.asyncDispose]() {
    await this.close()
  }
}
