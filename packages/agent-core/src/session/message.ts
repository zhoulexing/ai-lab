import type { UserMessage } from '@earendil-works/pi-ai'

export function userMessage(input: string): UserMessage {
  return { role: 'user', content: input, timestamp: Date.now() }
}
