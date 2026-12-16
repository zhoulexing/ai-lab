import { type ToolCall, validateToolArguments } from '@earendil-works/pi-ai'
import type { ToolRegistry } from './registry.js'

// 先检查整批 ID，避免已经执行部分工具才发现结果无法配对。
export function validCallIds(calls: ToolCall[]) {
  const ids = calls.map((call) => call.id)
  return ids.every((id) => id?.trim()) && new Set(ids).size === ids.length
}

export function prepareCall(tools: ToolRegistry, call: ToolCall) {
  const tool = tools.find(call.name)
  if (!tool) return { error: '工具不存在，请从可用工具中选择。' }

  try {
    const args: unknown = validateToolArguments(tool.definition, call)
    return { tool, args }
  } catch {
    // pi-ai 的原始错误可能包含完整参数。
    return { error: '参数校验失败，请按该工具的参数定义修正后重试。' }
  }
}
