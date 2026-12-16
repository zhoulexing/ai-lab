import { once } from 'node:events'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AgentClient, query, type SDKMessage } from '../src/index.js'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ai-lab-sdk-'))
  vi.stubEnv('AI_LAB_HOME', home)
  const config = {
    defaultModel: 'openai/gpt-4.1-mini',
    providers: {
      openai: { apiKey: 'test-only', api: 'openai-responses', models: ['gpt-4.1-mini'] },
    },
  }
  writeFileSync(join(home, 'config.json'), JSON.stringify(config), { mode: 0o600 })
  vi.stubEnv('NODE_OPTIONS', `--import=${new URL('./offline.mjs', import.meta.url).href}`)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

async function collect(stream: AsyncIterable<SDKMessage>) {
  const messages: SDKMessage[] = []
  for await (const message of stream) messages.push(message)
  return messages
}

it('query 自动关闭进程，可在新进程恢复先前的会话', async () => {
  const first = await collect(query({ prompt: '第一行\n第二行', options: { cwd: home } }))
  expect(first.map((m) => m.type)).toEqual(['system', 'assistant', 'result'])
  const start = first[0]
  if (start?.type !== 'system') throw new Error('缺少会话 ID')
  expect(start.tools).toEqual(['Read'])
  expect(first.at(-1)).toMatchObject({ result: '收到第 1 轮', status: 'completed' })
  const next = await collect(
    query({
      prompt: '继续',
      options: { cwd: home, resume: start.sessionId, disabledTools: ['Read'] },
    }),
  )
  expect(next[0]).toMatchObject({ type: 'system', tools: [] })
  expect(next.at(-1)).toMatchObject({ sessionId: start.sessionId, result: '收到第 2 轮' })
})

it('AgentClient 复用会话，取消不污染下一轮，关闭后拒绝提问', async () => {
  const client = new AgentClient({ persistSession: false, allowedTools: ['Read'] })
  try {
    const first = await collect(client.query('开始'))
    expect(first[0]).toMatchObject({ model: 'gpt-4.1-mini', tools: ['Read'] })
    const waiting = client.query('WAIT')
    expect((await waiting.next()).value).toEqual(first[0])
    await expect(client.query('并发').next()).rejects.toThrow('正在运行')
    client.interrupt()
    expect((await collect(waiting)).at(-1)).toMatchObject({ status: 'aborted' })
    const next = await collect(client.query('继续'))
    expect(next[0]).toEqual(first[0])
    expect(next.at(-1)).toMatchObject({ result: '收到第 2 轮' })
    expect(readdirSync(home)).toEqual(['config.json'])
  } finally {
    await client.close()
  }
  await expect(client.query('再见').next()).rejects.toThrow('已关闭')
})

it('不支持的模型和无效工作目录不会留下等待中的客户端', async () => {
  await expect(collect(query({ prompt: 'x', options: { model: 'not-a-model' } }))).rejects.toThrow(
    '未找到',
  )
  await expect(
    collect(query({ prompt: 'x', options: { cwd: join(home, 'missing') } })),
  ).rejects.toThrow('启动')
})

it('拒绝无效选项，已取消的信号不启动 CLI', async () => {
  expect(() => new AgentClient({ maxTurns: 0 })).toThrow()
  const signal = AbortSignal.abort()
  await expect(query({ prompt: 'x', options: { signal } }).next()).rejects.toMatchObject({
    name: 'AbortError',
  })
})

it('提前退出迭代会清理 CLI，避免未读取的数据流入下一轮', async () => {
  const client = new AgentClient()
  for await (const message of client.query('WAIT')) {
    expect(message.type).toBe('system')
    break
  }
  await expect(client.query('重试').next()).rejects.toThrow('已关闭')
})

it('运行中取消后可以在原进程继续提问', async () => {
  const client = new AgentClient()
  try {
    const controller = new AbortController()
    const waiting = client.query('WAIT', controller.signal)
    expect((await waiting.next()).value).toMatchObject({ type: 'system' })
    controller.abort()
    expect((await collect(waiting)).at(-1)).toMatchObject({ status: 'aborted' })
    expect((await collect(client.query('继续'))).at(-1)).toMatchObject({ result: '收到第 1 轮' })
  } finally {
    await client.close()
  }
})

it('SDK 可覆盖配置中的重试次数并收到脱敏的重试和最终错误', async () => {
  vi.stubEnv('NODE_OPTIONS', '')
  let attempts = 0
  const server = createServer((req, res) => {
    req.resume()
    attempts++
    res.writeHead(503, {
      'Content-Type': 'application/json',
      'x-request-id': `req_${attempts}`,
      'retry-after-ms': '5',
    })
    res.end(JSON.stringify({ error: { message: 'overloaded local-test-only' } }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('缺少监听端口')
    const provider = {
      apiKey: 'local-test-only',
      api: 'openai-responses',
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      models: ['test-model'],
    }
    const config = {
      defaultModel: 'local/test-model',
      maxRetries: 0,
      providers: { local: provider },
    }
    writeFileSync(join(home, 'config.json'), JSON.stringify(config), { mode: 0o600 })
    const messages = await collect(
      query({ prompt: '查询', options: { maxRetries: 1, persistSession: false } }),
    )
    expect(attempts).toBe(2)
    expect(messages.map((m) => m.type)).toEqual(['system', 'retry', 'result'])
    expect(messages[1]).toMatchObject({
      retry: 1,
      maxRetries: 1,
      error: expect.stringContaining('req_1'),
    })
    expect(messages[2]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('overloaded'),
      modelError: { status: 503, attempts: 2, requestId: 'req_2' },
    })
    expect(JSON.stringify(messages)).not.toContain('local-test-only')
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
