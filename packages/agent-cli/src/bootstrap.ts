import { type AgentEvent, createAgent, createBuiltinTools } from '@ai-lab/agent-core'
import type { ResultMessage, RuntimeOptions, Send } from './exec/protocol.js'
import { liveModel } from './live.js'
import { sessionStore } from './sessions.js'

function forward(event: AgentEvent, send: Send) {
  switch (event.type) {
    case 'model_retry':
      send({
        type: 'retry',
        retry: event.retry,
        maxRetries: event.maxRetries,
        delayMs: event.delayMs,
        error: event.error,
      })
      break
    case 'text_delta':
      send({ type: 'assistant', content: event.delta })
      break
    case 'tool_start':
      send({ type: 'tool_use', name: event.name, toolCallId: event.toolCallId, input: event.input })
      break
    case 'tool_end':
      send({
        type: 'tool_result',
        name: event.name,
        toolCallId: event.toolCallId,
        status: event.status,
        content: event.content,
      })
      break
  }
}

export async function bootstrap(options: RuntimeOptions) {
  const id = options.resume ?? crypto.randomUUID()
  const store = sessionStore(id)
  const history = options.resume ? store.load() : []
  const tools = createBuiltinTools(process.cwd(), options)
  const selected = await liveModel(options.provider, options.model)
  const agent = createAgent({
    ...selected,
    tools,
    systemPrompt: options.systemPrompt ?? '',
    maxSteps: options.maxTurns ?? 8,
    maxRetries: options.maxRetries ?? selected.maxRetries,
  })
  const session = agent.createSession(history)
  const info = {
    sessionId: id,
    model: selected.model.id,
    provider: selected.model.provider,
    tools: tools.map((tool) => tool.definition.name),
  }

  async function run(
    prompt: string,
    signal: AbortSignal,
    send: Send,
    onModelEnd?: (event: Extract<AgentEvent, { type: 'model_end' }>) => void,
  ): Promise<ResultMessage> {
    send({ type: 'system', ...info })
    const { text, ...outcome } = await session.run(prompt, {
      signal,
      onEvent(event) {
        if (event.type === 'model_end') onModelEnd?.(event)
        forward(event, send)
      },
    })
    if (options.persistSession !== false && outcome.status === 'completed') {
      store.save(session.snapshot())
    }
    const result: ResultMessage = { type: 'result', sessionId: id, result: text, ...outcome }
    send(result)
    return result
  }

  return { info, run, snapshot: session.snapshot, contextWindow: selected.contextWindow }
}

export type Runtime = Awaited<ReturnType<typeof bootstrap>>
