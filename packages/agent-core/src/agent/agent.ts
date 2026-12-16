import type { Message } from '@earendil-works/pi-ai'
import { createSession } from '../session/session.js'
import { type CoreOptions, configureAgent } from './config.js'

export function createAgent(options: CoreOptions) {
  const config = configureAgent(options)
  return { createSession: (history?: Message[]) => createSession(config, history) }
}
