import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { cliArguments } from '@ai-lab/agent-cli/entry'
import { type InputMessage, messageSchema, type SDKMessage } from '@ai-lab/agent-cli/protocol'

export function startProcess(cwd?: string) {
  const args = [
    ...cliArguments(),
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
  ]
  const child = spawn(process.execPath, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const output = lines[Symbol.asyncIterator]()
  let failure: Error | undefined
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))

  // 诊断输出不混入消息流，运行时错误通过结构化 error 消息返回。
  child.stderr.resume()
  child.on('error', () => {
    failure = new Error('启动 Agent CLI 失败，请检查工作目录和安装。')
    lines.close()
  })
  child.stdin.on('error', () => {
    failure = new Error('Agent CLI 输入管道已关闭。')
    lines.close()
  })

  function write(message: InputMessage) {
    if (!child.stdin.writable) throw failure ?? new Error('Agent CLI 已退出。')
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  async function read(): Promise<SDKMessage> {
    const { done, value } = await output.next()
    if (done) throw failure ?? new Error('Agent CLI 在返回结果前退出。')
    try {
      return messageSchema.parse(JSON.parse(value))
    } catch {
      throw new Error('无法解析 Agent CLI 消息，请检查 SDK 与 CLI 版本。')
    }
  }

  async function close() {
    child.stdin.end()
    const timer = setTimeout(() => child.kill('SIGKILL'), 1500)
    timer.unref()
    try {
      await closed
    } finally {
      clearTimeout(timer)
      lines.close()
    }
  }

  return { write, read, close }
}
