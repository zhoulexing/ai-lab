import chalk from 'chalk'
import { Text } from 'ink'
import wrapAnsi from 'wrap-ansi'
import type { ToolMessage, UIMessage } from '../state/types.js'
import { accent, colors, muted, plain } from '../theme/index.js'
import { markdown } from './Markdown.js'

function toolCall(call: ToolMessage, debug: boolean) {
  const labels = { ok: '完成', running: '执行中', error: '错误', aborted: '已中断' }
  const color =
    call.status === 'ok' ? colors.success : call.status === 'error' ? colors.error : colors.accent
  const header =
    chalk.hex(color)('● ') + chalk.bold(plain(call.name)) + muted(`  ${labels[call.status]}`)
  if (!debug && call.status !== 'error') return header
  const args = plain(JSON.stringify(call.input))
  return header + muted(`\n  ├ ${args}\n  └ ${plain(call.content)}`)
}

function format(message: UIMessage, debug: boolean) {
  switch (message.type) {
    case 'user':
      return chalk.hex(colors.user).bold(`❯ ${plain(message.content)}`)
    case 'assistant':
      return accent('● ') + markdown(message.content).replaceAll('\n', '\n  ')
    case 'tool':
      return toolCall(message, debug)
    case 'notice':
      return muted(`  ${plain(message.content).replaceAll('\n', '\n  ')}`)
    case 'error':
      return chalk.hex(colors.error)(`! ${plain(message.content)}`)
  }
}

// 已完成的消息保持引用不变。新的流式片段只需要重新解析当前回答。
const cache = new WeakMap<UIMessage, { width: number; debug: boolean; lines: string[] }>()
export function messageLines(messages: UIMessage[], width: number, debug: boolean) {
  return messages.flatMap((message) => {
    const hit = cache.get(message)
    if (hit && hit.width === width && hit.debug === debug) return hit.lines
    const lines = wrapAnsi(format(message, debug), width, { hard: true, trim: false }).split('\n')
    if (message.type === 'user' || message.type === 'assistant') lines.unshift('')
    cache.set(message, { width, debug, lines })
    return lines
  })
}

export function MessageList({ lines }: { lines: string[] }) {
  return <Text wrap="truncate-end">{lines.join('\n')}</Text>
}
