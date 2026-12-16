import type { Context, Message } from '@earendil-works/pi-ai'
import type { AgentConfig } from '../agent/config.js'

export function buildContext(config: AgentConfig, messages: Message[]): Context {
  return {
    systemPrompt: config.systemPrompt,
    messages: [...messages],
    tools: config.tools.definitions,
  }
}
