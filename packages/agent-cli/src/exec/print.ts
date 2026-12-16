import { stdin, stdout } from 'node:process'
import type { Runtime } from '../bootstrap.js'
import type { SDKMessage } from './protocol.js'

export function formatRetry(message: Extract<SDKMessage, { type: 'retry' }>) {
  const { error, retry, maxRetries, delayMs } = message
  return `${error} · ${delayMs} ms 后重试 (${retry}/${maxRetries})`
}

export function writeMessage(message: SDKMessage) {
  stdout.write(`${JSON.stringify(message)}\n`)
}

export async function print(runtime: Runtime, prompts: string[], format: string) {
  if (!prompts.length && !stdin.isTTY) {
    stdin.setEncoding('utf8')
    let text = ''
    for await (const chunk of stdin) text += chunk
    prompts.push(text)
  }
  if (!prompts.length || prompts.some((s) => !s.trim())) throw new Error('请输入问题。')

  const controller = new AbortController()
  const interrupt = () => controller.abort()
  process.on('SIGINT', interrupt)
  try {
    for (const prompt of prompts) {
      const result = await runtime.run(prompt, controller.signal, (message) => {
        if (format === 'stream-json') writeMessage(message)
        else if (message.type === 'retry') console.error(formatRetry(message))
      })
      if (format === 'json') writeMessage(result)
      if (format === 'text') console.log(result.result)
      if (result.status !== 'completed') {
        console.error(result.error ?? result.status)
        process.exitCode = result.status === 'aborted' ? 130 : 1
        break
      }
    }
  } finally {
    process.off('SIGINT', interrupt)
  }
}
