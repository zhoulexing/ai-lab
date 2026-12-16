import { ModelRequestError } from '../model/error.js'
import type { RunResult } from './result.js'
import { type RunState, runStep } from './step.js'

export async function runLoop(run: RunState): Promise<RunResult> {
  const { config, signal, usage } = run
  let steps = 0

  try {
    while (steps < config.maxSteps) {
      signal.throwIfAborted()
      steps++
      const outcome = await runStep(run, steps)
      signal.throwIfAborted()
      if (outcome) return { ...outcome, steps, usage }
    }
    return { status: 'step_limit', text: '', steps, usage }
  } catch (error) {
    if (signal.aborted) return { status: 'aborted', text: '', steps, usage }
    if (error instanceof ModelRequestError) {
      return {
        status: 'failed',
        text: '',
        steps,
        usage,
        error: error.message,
        modelError: error.details,
      }
    }
    return { status: 'failed', text: '', steps, usage, error: '运行过程中发生异常。' }
  }
}
