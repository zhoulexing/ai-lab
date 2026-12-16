import { contentText, type Message } from '@earendil-works/pi-ai'
import type { ToolMessage, UIMessage } from './types.js'

export function readHistory(history: Message[]) {
  const messages: UIMessage[] = []
  const calls = new Map<string, ToolMessage>()
  let contextTokens = 0

  for (const message of history) {
    if (message.role === 'user') {
      messages.push({ type: 'user', content: contentText(message.content) })
    } else if (message.role === 'assistant') {
      contextTokens = message.usage.totalTokens || 0
      const content = contentText(message.content)
      if (content) messages.push({ type: 'assistant', content })
      for (const block of message.content) {
        if (block.type !== 'toolCall') continue
        const call: ToolMessage = {
          type: 'tool',
          id: block.id,
          name: block.name,
          input: block.arguments,
          status: 'running',
          content: '',
        }
        calls.set(block.id, call)
        messages.push(call)
      }
    } else if (message.role === 'toolResult') {
      const call = calls.get(message.toolCallId)
      if (call) {
        call.status = message.isError ? 'error' : 'ok'
        call.content = contentText(message.content)
      }
    }
  }
  return { messages, contextTokens }
}
