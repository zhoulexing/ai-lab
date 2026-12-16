import type { Usage } from '@earendil-works/pi-ai'
import type { ModelError } from '../model/error.js'

export type RunStatus = 'completed' | 'failed' | 'aborted' | 'truncated' | 'step_limit'
export type RunUsage = Pick<Usage, 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'totalTokens'>

export interface Outcome {
  status: RunStatus
  text: string
  error?: string
  modelError?: ModelError
}

export interface RunResult extends Outcome {
  steps: number
  usage: RunUsage
}

export function addUsage(total: RunUsage, usage: Usage) {
  total.input += usage.input
  total.output += usage.output
  total.cacheRead += usage.cacheRead
  total.cacheWrite += usage.cacheWrite
  total.totalTokens += usage.totalTokens
}
