import type { Runtime } from '../../bootstrap.js'
import type { ResultMessage, SDKMessage } from '../../exec/protocol.js'

export type ToolMessage = {
  type: 'tool'
  id: string
  name: string
  input: Record<string, unknown>
  status: 'running' | 'ok' | 'error' | 'aborted'
  content: string
}

export type UIMessage =
  | { type: 'user' | 'assistant' | 'notice' | 'error'; content: string }
  | ToolMessage

export type Choice = { value: string; label: string; hint: string }
export type Panel = { kind: 'model' | 'resume' | 'help'; items: Choice[] }

export interface TUIState {
  info: Runtime['info']
  contextWindow: number | undefined
  contextTokens: number
  pendingTokens: number
  messages: UIMessage[]
  status: 'idle' | 'thinking' | 'retrying' | 'streaming' | 'tool' | 'loading'
  usage: ResultMessage['usage']
  estimate: number | undefined
  debug: boolean
  panel: Panel | null
}

export type Action =
  | { type: 'start'; prompt: string }
  | { type: 'event'; message: SDKMessage; elapsed: number }
  | { type: 'modelEnd'; tokens: number; cost: number }
  | { type: 'notice' | 'error'; content: string }
  | { type: 'panel'; panel: Panel | null }
  | { type: 'loading' | 'debug' }
  | { type: 'switch'; runtime: Runtime; keep: boolean }
