import { type AssistantMessage, contentText, type ToolCall } from '@earendil-works/pi-ai'
import { validCallIds } from '../tools/validation.js'
import type { Outcome } from './result.js'

export function checkStop(
  message: AssistantMessage,
  calls: ToolCall[],
  lastStep: boolean,
): Outcome | undefined {
  const text = contentText(message.content)
  switch (message.stopReason) {
    case 'aborted':
      return { status: 'aborted', text: '' }
    case 'length':
      return { status: 'truncated', text }
    case 'stop':
      if (calls.length === 0) return { status: 'completed', text }
      break
    case 'toolUse':
      break
    default:
      return { status: 'failed', text: '', error: '模型尚未返回完整响应。' }
  }

  if (calls.length === 0 || !validCallIds(calls)) {
    return { status: 'failed', text: '', error: '工具调用缺失或调用 ID 无效。' }
  }
  // 已没有机会把工具结果交还模型，避免白执行最后一批工具。
  if (lastStep) return { status: 'step_limit', text: '' }
}
