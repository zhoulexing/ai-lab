import type { RuntimeOptions } from '@ai-lab/agent-cli/protocol'

export type { ResultMessage, SDKMessage } from '@ai-lab/agent-cli/protocol'

export interface HarnessOption extends RuntimeOptions {
  /** 子进程的工作目录，不修改宿主进程的 cwd。 */
  cwd?: string
  /** 仅用于本地取消，不会通过 JSON 传输。 */
  signal?: AbortSignal
}

export interface QueryInput {
  prompt: string
  options?: HarnessOption
}
