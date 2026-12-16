import type { Runtime } from '../../bootstrap.js'
import { formatRetry } from '../../exec/print.js'
import type { ResultMessage, SDKMessage } from '../../exec/protocol.js'
import { readHistory } from './history.js'
import type { Action, TUIState, UIMessage } from './types.js'

export function initialState(runtime: Runtime): TUIState {
  return {
    info: runtime.info,
    contextWindow: runtime.contextWindow,
    ...readHistory(runtime.snapshot()),
    pendingTokens: 0,
    status: 'idle',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
    estimate: 0,
    debug: false,
    panel: null,
  }
}

function append(state: TUIState, message: UIMessage): TUIState {
  return { ...state, messages: [...state.messages, message] }
}

function finish(state: TUIState, result: ResultMessage, elapsed: number): TUIState {
  const usage = { ...state.usage }
  for (const key of Object.keys(usage) as (keyof typeof usage)[]) {
    usage[key] += result.usage[key]
  }
  const labels = {
    aborted: '已中断',
    failed: '请求失败',
    step_limit: '已达到最大步数',
    truncated: '回答已截断',
  }
  let next: TUIState = { ...state, status: 'idle', usage, pendingTokens: 0 }
  if (result.status !== 'completed') {
    next = append(next, {
      type: result.status === 'aborted' ? 'notice' : 'error',
      content: result.error ?? labels[result.status],
    })
  } else if (result.result && state.messages.at(-1)?.type !== 'assistant') {
    next = append(next, { type: 'assistant', content: result.result })
  }
  return append(next, {
    type: 'notice',
    content: `${result.steps} 步 · ${result.usage.totalTokens} tokens · ${(elapsed / 1000).toFixed(1)}s`,
  })
}

function receive(state: TUIState, message: SDKMessage, elapsed: number): TUIState {
  const { messages } = state
  switch (message.type) {
    case 'system':
      return state
    case 'retry':
      return append(
        { ...state, status: 'retrying' },
        { type: 'notice', content: formatRetry(message) },
      )
    case 'assistant': {
      const last = messages.at(-1)
      const next = { ...state, status: 'streaming' as const }
      if (last?.type !== 'assistant') return append(next, message)
      return {
        ...next,
        messages: [
          ...messages.slice(0, -1),
          {
            type: 'assistant',
            content: last.content + message.content,
          },
        ],
      }
    }
    case 'tool_use':
      return append(
        { ...state, status: 'tool' },
        {
          type: 'tool',
          id: message.toolCallId,
          name: message.name,
          input: message.input,
          content: '',
          status: 'running',
        },
      )
    case 'tool_result': {
      const index = messages.findLastIndex(
        (item) => item.type === 'tool' && item.id === message.toolCallId,
      )
      const call = messages[index]
      if (call?.type !== 'tool') return state
      const updated = { ...call, status: message.status, content: message.content }
      return { ...state, status: 'thinking', messages: messages.with(index, updated) }
    }
    case 'result':
      return finish(state, message, elapsed)
    case 'error':
      return append({ ...state, status: 'idle' }, { type: 'error', content: message.error })
  }
}

export function reducer(state: TUIState, action: Action): TUIState {
  switch (action.type) {
    case 'start':
      return append({ ...state, status: 'thinking' }, { type: 'user', content: action.prompt })
    case 'event':
      return receive(state, action.message, action.elapsed)
    case 'modelEnd':
      return {
        ...state,
        contextTokens: action.tokens || state.contextTokens,
        pendingTokens: state.pendingTokens + action.tokens,
        estimate:
          state.estimate === undefined || (action.tokens > 0 && !action.cost)
            ? undefined
            : state.estimate + action.cost,
      }
    case 'notice':
    case 'error':
      return append({ ...state, status: 'idle', panel: null, pendingTokens: 0 }, action)
    case 'debug':
      return { ...state, debug: !state.debug }
    case 'panel':
      return { ...state, panel: action.panel }
    case 'loading':
      return { ...state, status: 'loading', panel: null }
    case 'switch': {
      const next = initialState(action.runtime)
      return {
        ...next,
        usage: state.usage,
        estimate: state.estimate,
        debug: state.debug,
        messages: action.keep
          ? [...state.messages, { type: 'notice', content: '── 新会话 ──' }]
          : next.messages,
      }
    }
  }
}
