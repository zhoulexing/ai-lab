import { createInterface } from 'node:readline'
import { bootstrap, type Runtime } from '../bootstrap.js'
import { writeMessage } from './print.js'
import { inputSchema, type RuntimeOptions } from './protocol.js'

function parseLine(line: string) {
  try {
    return inputSchema.parse(JSON.parse(line))
  } catch {
    throw new Error('无效的 stream-json 输入。')
  }
}

// 单个进程对应一个会话。等待模型时继续读取控制消息，以便及时取消。
export async function serve(defaults: RuntimeOptions) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  let runtime: Runtime | undefined
  let active: AbortController | undefined
  let pending = Promise.resolve()
  let started = false
  let stopped = false
  const interrupt = () => active?.abort()
  process.on('SIGINT', interrupt)

  try {
    for await (const line of lines) {
      if (!line.trim()) continue
      const message = parseLine(line)
      if (message.type === 'interrupt') {
        interrupt()
        continue
      }
      if (started && message.options) throw new Error('只能在首条消息中配置会话。')
      started = true
      const controller = new AbortController()
      active ??= controller
      pending = pending.then(async () => {
        if (stopped) return
        active = controller
        if (!runtime) {
          // 两个入口都可以收紧工具权限，不能用一侧的列表覆盖另一侧的禁用项。
          const disabledTools = [
            ...(defaults.disabledTools ?? []),
            ...(message.options?.disabledTools ?? []),
          ]
          runtime = await bootstrap({ ...message.options, ...defaults, disabledTools })
        }
        if (!stopped) {
          await runtime.run(message.prompt, controller.signal, (event) => {
            if (!stopped) writeMessage(event)
          })
        }
        active = undefined
      })
      // 启动失败时结束读取，在下面统一传递异常。
      void pending.catch(() => lines.close())
    }
    await pending
  } finally {
    stopped = true
    interrupt()
    process.off('SIGINT', interrupt)
    lines.close()
    process.stdin.pause()
  }
}
