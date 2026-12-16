import type { StopReason } from '@earendil-works/pi-ai'
import type { RunStatus } from '../loop/result.js'

type ToolInfo = { name: string; toolCallId: string }

export type EventData =
  | { type: 'run_start' }
  | { type: 'step_start' }
  | { type: 'text_delta'; delta: string }
  | { type: 'model_retry'; retry: number; maxRetries: number; delayMs: number; error: string }
  | { type: 'model_end'; reason: StopReason; tokens: number; cost: number }
  | ({ type: 'tool_start'; input: Record<string, unknown> } & ToolInfo)
  | ({ type: 'tool_end'; content: string; status: 'ok' | 'error' | 'aborted' } & ToolInfo)
  | { type: 'step_end' }
  | { type: 'run_end'; status: RunStatus }

export type AgentEvent = EventData & { runId: string; step: number; elapsedMs: number }
export type Emit = (event: EventData) => void
