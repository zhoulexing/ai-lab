import type { ToolCall, ToolResultMessage } from '@earendil-works/pi-ai'
import { withCancellation } from '../loop/cancellation.js'
import { ToolInputError } from './define.js'
import type { ToolRegistry } from './registry.js'
import { prepareCall } from './validation.js'

export async function executeTool(tools: ToolRegistry, call: ToolCall, signal: AbortSignal) {
  function result(text: string, isError: boolean): ToolResultMessage {
    return {
      role: 'toolResult',
      toolCallId: call.id,
      toolName: call.name,
      content: [{ type: 'text', text }],
      isError,
      timestamp: Date.now(),
    }
  }

  const prepared = prepareCall(tools, call)
  if (!prepared.tool) return result(prepared.error, true)

  const { tool, args } = prepared
  try {
    const data = await withCancellation(signal, () => tool.execute(args, { signal }))
    return result(JSON.stringify(data), false)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof ToolInputError) return result(error.message, true)
    return result('工具执行失败，请检查输入或告知用户数据不可用。', true)
  }
}
