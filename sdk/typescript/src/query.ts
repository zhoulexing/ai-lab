import { AgentClient } from './client.js'
import type { QueryInput, SDKMessage } from './types.js'

/** 单次提问自动管理子进程。连续追问请复用 AgentClient。 */
export async function* query({ prompt, options }: QueryInput): AsyncGenerator<SDKMessage> {
  const client = new AgentClient(options)
  try {
    yield* client.query(prompt)
  } finally {
    await client.close()
  }
}
