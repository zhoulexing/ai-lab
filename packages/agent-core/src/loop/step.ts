import { contentText, type Message, type ToolCall } from '@earendil-works/pi-ai'
import type { AgentConfig } from '../agent/config.js'
import { buildContext } from '../context/builder.js'
import type { Emit } from '../event/types.js'
import { callModel } from '../model/pi-ai.js'
import { executeTool } from '../tools/executor.js'
import type { RunUsage } from './result.js'
import { checkStop } from './stop-condition.js'

export interface RunState {
  config: AgentConfig
  messages: Message[]
  signal: AbortSignal
  usage: RunUsage
  emit: Emit
}

export async function runStep(run: RunState, step: number) {
  run.emit({ type: 'step_start' })
  try {
    return await requestAndExecute(run, step)
  } finally {
    run.emit({ type: 'step_end' })
  }
}

async function requestAndExecute(run: RunState, step: number) {
  const { config, messages, signal, usage, emit } = run
  const context = buildContext(config, messages)
  const reply = await callModel(config, context, signal, emit, usage)
  signal.throwIfAborted()

  // 一条 assistant 消息可以请求多个工具，必须先保留原消息，再逐条追加结果。
  messages.push(reply)
  const calls = reply.content.filter((block) => block.type === 'toolCall')
  const outcome = checkStop(reply, calls, step === config.maxSteps)
  if (outcome) return outcome

  for (const call of calls) {
    signal.throwIfAborted()
    await runTool(run, call)
  }
}

async function runTool({ config, messages, signal, emit }: RunState, call: ToolCall) {
  const info = { name: call.name, toolCallId: call.id }
  emit({ type: 'tool_start', ...info, input: structuredClone(call.arguments) })

  try {
    const result = await executeTool(config.tools, call, signal)
    signal.throwIfAborted()
    messages.push(result)
    emit({
      type: 'tool_end',
      ...info,
      content: contentText(result.content),
      status: result.isError ? 'error' : 'ok',
    })
  } catch (error) {
    emit({ type: 'tool_end', ...info, content: '', status: signal.aborted ? 'aborted' : 'error' })
    throw error
  }
}
