import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { Message } from '@earendil-works/pi-ai'
import { z } from 'zod'
import { agentHome } from './settings.js'

const block = z
  .object({ type: z.string() })
  .loose()
  .refine((value) => {
    if (value.type === 'text') return typeof value.text === 'string'
    if (value.type === 'toolCall') {
      return (
        typeof value.id === 'string' &&
        typeof value.name === 'string' &&
        z.record(z.string(), z.unknown()).safeParse(value.arguments).success
      )
    }
    return true
  })

const message = z.discriminatedUnion('role', [
  z.object({ role: z.literal('user'), content: z.string() }),
  z.object({
    role: z.literal('assistant'),
    content: z.array(block),
    api: z.string(),
    model: z.string(),
    provider: z.string(),
    usage: z.object({ totalTokens: z.number().nonnegative() }),
  }),
  z.object({
    role: z.literal('toolResult'),
    toolName: z.string(),
    toolCallId: z.string(),
    content: z.array(block),
    isError: z.boolean(),
  }),
])

const transcript = z.object({
  version: z.literal(1),
  revision: z.uuid(),
  cwd: z.string(),
  // 仅校验会话边界，保留 pi-ai 在消息上携带的完整元数据。
  messages: z.array(z.custom<Message>((value) => message.safeParse(value).success)),
})

// 仅列出当前目录可恢复的记录，不让一份损坏的文件阻塞整个选择器。
export function listSessions() {
  const dir = join(agentHome(), 'sessions')
  if (!existsSync(dir)) return []
  const sessions = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const id = entry.name.slice(0, -5)
    if (!z.uuid().safeParse(id).success) continue
    try {
      const messages = sessionStore(id).load()
      const first = messages.find((message) => message.role === 'user')
      const title = typeof first?.content === 'string' ? first.content : id
      const modified = statSync(join(dir, entry.name)).mtimeMs
      sessions.push({ id, title: title.replace(/\s+/g, ' ').slice(0, 100), modified })
    } catch {
      // 包括其他工作目录的会话。
    }
  }
  return sessions.sort((a, b) => b.modified - a.modified)
}

export function sessionStore(id: string) {
  const dir = join(agentHome(), 'sessions')
  const path = join(dir, `${z.uuid().parse(id)}.json`)

  let revision: string | undefined

  function load(): Message[] {
    try {
      const data = transcript.parse(JSON.parse(readFileSync(path, 'utf8')))
      if (data.cwd === process.cwd()) {
        revision = data.revision
        return data.messages
      }
    } catch {
      throw new Error('会话不存在或记录已损坏。')
    }
    throw new Error('请在创建该会话的工作目录中恢复。')
  }

  function save(messages: Message[]) {
    const lock = `${path}.lock`
    const temp = `${path}.${crypto.randomUUID()}`
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(lock, String(process.pid), { mode: 0o600, flag: 'wx' })
    } catch {
      throw new Error('会话正在写入或目录不可写。')
    }

    try {
      // 两个 CLI 可能同时恢复同一份历史。拒绝用旧快照覆盖另一进程的新回答。
      const current = existsSync(path) ? readRevision(path) : undefined
      if (current !== revision) throw new Error('会话已被其他进程修改，请重新恢复。')

      const data = { version: 1, revision: crypto.randomUUID(), cwd: process.cwd(), messages }
      writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
      renameSync(temp, path)
      revision = data.revision
    } finally {
      rmSync(lock, { force: true })
      rmSync(temp, { force: true })
    }
  }

  return { load, save }
}

function readRevision(path: string): string {
  try {
    return z.uuid().parse(JSON.parse(readFileSync(path, 'utf8')).revision)
  } catch {
    throw new Error('会话记录已损坏，停止写入。')
  }
}
