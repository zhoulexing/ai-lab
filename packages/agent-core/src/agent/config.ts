import type { Api, Model, Models } from '@earendil-works/pi-ai'
import type { AgentTool } from '../tools/define.js'
import { registerTools } from '../tools/registry.js'

export interface CoreOptions {
  models: Models
  model: Model<Api>
  systemPrompt?: string
  tools?: readonly AgentTool[]
  maxSteps?: number
  maxRetries?: number | undefined
}

export function configureAgent(options: CoreOptions) {
  const { models, model, systemPrompt = '', tools = [], maxSteps = 8, maxRetries = 2 } = options
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 1) {
    throw new RangeError('maxSteps 必须是正整数')
  }

  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0 || maxRetries > 10) {
    throw new RangeError('maxRetries 必须是 0 到 10 之间的整数')
  }

  return { models, model, systemPrompt, maxSteps, maxRetries, tools: registerTools(tools) }
}

export type AgentConfig = ReturnType<typeof configureAgent>
