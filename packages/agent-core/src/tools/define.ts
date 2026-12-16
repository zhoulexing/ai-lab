import type { JsonValue, Tool } from '@earendil-works/pi-ai'
import type { Schema, Static } from '@earendil-works/pi-schema'

// 只有明确可返回给模型的输入错误才使用此类型。
export class ToolInputError extends Error {}

type ToolOutput = JsonValue | Promise<JsonValue>

export interface AgentTool {
  definition: Tool
  execute: (args: unknown, context: { signal: AbortSignal }) => ToolOutput
}

export function defineTool<S extends Schema>(
  options: Tool<S> & {
    execute: (args: Static<S>, context: { signal: AbortSignal }) => ToolOutput
  },
): AgentTool {
  const { execute, ...definition } = options

  // 注册表中工具的参数各不相同。执行器会先用该工具自己的 Schema 校验。
  return {
    definition,
    execute: (args, context) => execute(args as Static<S>, context),
  }
}
