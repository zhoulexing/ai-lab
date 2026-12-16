import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { createModels, createProvider, type Model } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { expect, it } from 'vitest'
import { type AgentEvent, createAgent } from '../src/index.js'
import { echo } from './fixture.js'

// 使用 pi-ai 的 HTTP 客户端和协议解析器。地址只指向本测试创建的本机服务。
function localModel(baseUrl: string) {
  const model: Model<'openai-completions'> = {
    id: 'local-test',
    name: 'Local test',
    api: 'openai-completions',
    provider: 'local-test',
    baseUrl,
    input: ['text'],
    reasoning: false,
    contextWindow: 8192,
    maxTokens: 512,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }

  const models = createModels()
  models.setProvider(
    createProvider({
      id: model.provider,
      name: model.name,
      baseUrl,
      models: [model],
      api: openAICompletionsApi(),
      auth: {
        apiKey: {
          name: 'Local test',
          resolve: async () => ({ auth: { apiKey: 'local-test-only' } }),
        },
      },
    }),
  )
  return { models, model }
}

function chunk(delta: object, finish: string | null = null) {
  const payload = { choices: [{ index: 0, delta, finish_reason: finish }] }
  return `data: ${JSON.stringify(payload)}\n\n`
}

it('通过本机 HTTP 流接收分段工具参数，回传匹配的结果并读取最终文本', async () => {
  const requests: { messages: object[] }[] = []
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const part of request) body += part
    requests.push(JSON.parse(body))

    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (requests.length === 1) {
      const first = {
        index: 0,
        id: 'call_1',
        type: 'function',
        function: { name: 'echo', arguments: '{"text":' },
      }
      const second = { index: 0, function: { arguments: '"你好"}' } }
      response.write(chunk({ role: 'assistant', tool_calls: [first] }))
      response.write(chunk({ tool_calls: [second] }, 'tool_calls'))
    } else {
      response.write(chunk({ role: 'assistant', content: '收到了' }, 'stop'))
    }
    response.end('data: [DONE]\n\n')
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('缺少监听端口')
    const local = localModel(`http://127.0.0.1:${address.port}/v1`)
    const agent = createAgent({ ...local, tools: [echo] })
    const result = await agent.createSession().run('测试', { signal: AbortSignal.timeout(3000) })

    expect(result).toMatchObject({ status: 'completed', text: '收到了', steps: 2 })
    expect(requests[0]).toMatchObject({ stream: true, tools: [{ function: { name: 'echo' } }] })
    expect(requests[1]?.messages.at(-1)).toMatchObject({
      role: 'tool',
      tool_call_id: 'call_1',
      content: '"你好"',
    })
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

async function runRequests(
  respond: (response: ServerResponse, count: number) => void,
  options: { maxRetries?: number; cancelOnRetry?: boolean } = {},
) {
  const requests: object[] = []
  const events: AgentEvent[] = []
  const controller = new AbortController()
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const part of request) body += part
    requests.push(JSON.parse(body))
    respond(response, requests.length)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('缺少监听端口')
    const local = localModel(`http://127.0.0.1:${address.port}/v1`)
    const session = createAgent({
      ...local,
      tools: [echo],
      maxRetries: options.maxRetries,
    }).createSession()
    const result = await session.run('测试', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3500)]),
      onEvent(event) {
        events.push(event)
        if (options.cancelOnRetry && event.type === 'model_retry') controller.abort()
      },
    })
    return { requests, events, result, history: session.snapshot() }
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

function failure(
  response: ServerResponse,
  status: number,
  message: string,
  headers: Record<string, string> = {},
) {
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'x-request-id': 'req_test_123',
    'retry-after-ms': '5',
    ...headers,
  })
  response.end(
    JSON.stringify({ error: { message, code: 'provider_error', metadata: 'private-payload' } }),
  )
}

it('限流后只重做失败的模型请求，之前的工具只执行一次', async () => {
  const { requests, events, result, history } = await runRequests((res, count) => {
    if (count === 2) return failure(res, 429, 'rate limited')
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (count === 1) {
      const call = {
        index: 0,
        id: 'one',
        type: 'function',
        function: { name: 'echo', arguments: '{"text":"ok"}' },
      }
      res.write(chunk({ role: 'assistant', tool_calls: [call] }, 'tool_calls'))
    } else {
      res.write(chunk({ role: 'assistant', content: '成功' }, 'stop'))
    }
    res.end('data: [DONE]\n\n')
  })
  expect(result).toMatchObject({ status: 'completed', steps: 2, text: '成功' })
  expect(requests).toHaveLength(3)
  expect(requests[1]).toEqual(requests[2])
  expect(history.filter((m) => m.role === 'toolResult')).toHaveLength(1)
  expect(events.filter((e) => e.type === 'tool_start')).toHaveLength(1)
  expect(events.filter((e) => e.type === 'model_retry')).toMatchObject([
    { step: 2, retry: 1, maxRetries: 2, delayMs: 5, error: expect.stringContaining('HTTP 429') },
  ])
})

it('服务不可用时两次重试耗尽，返回最后一次的脱敏错误和请求 ID', async () => {
  const { requests, events, result, history } = await runRequests((res, count) => {
    failure(
      res,
      503,
      `outage ${count} local-test-only https://host.invalid/?token=private-link Authorization: Bearer private-token`,
      { 'x-request-id': `trace-${count}` },
    )
  })
  expect(requests).toHaveLength(3)
  expect(result).toMatchObject({
    status: 'failed',
    steps: 1,
    modelError: {
      attempts: 3,
      status: 503,
      requestId: 'trace-3',
      message: expect.stringContaining('outage 3'),
    },
  })
  expect(result.error).toContain('已重试 2 次')
  expect(events.filter((e) => e.type === 'model_retry')).toHaveLength(2)
  expect(JSON.stringify({ events, result })).not.toMatch(/private-|local-test-only|host\.invalid/)
  expect(history).toEqual([])
})

it.each([
  [401, 'invalid_api_key', {}],
  [403, 'access denied', {}],
  [400, 'invalid field', {}],
  [429, 'insufficient_quota', {}],
  [500, 'context_length_exceeded', {}],
  [503, 'overloaded', { 'x-should-retry': 'false' }],
  [503, 'long wait', { 'retry-after-ms': '61000' }],
] as const)('HTTP %s %s 直接返回原因，无额外请求', async (status, message, headers) => {
  const { requests, result } = await runRequests((res) => failure(res, status, message, headers))
  expect(requests).toHaveLength(1)
  expect(result.modelError).toMatchObject({ status, attempts: 1, requestId: 'req_test_123' })
  expect(result.error).toContain(message)
})

it('maxRetries 为 0 时关闭自动重试', async () => {
  const { requests, result } = await runRequests((res) => failure(res, 502, 'bad gateway'), {
    maxRetries: 0,
  })
  expect(requests).toHaveLength(1)
  expect(result.status).toBe('failed')
})

it('等待 Retry-After 期间允许取消，取消立即结束且没有新请求', async () => {
  const { requests, events, result } = await runRequests(
    (res) => failure(res, 429, 'too many requests', { 'retry-after-ms': '', 'retry-after': '30' }),
    { cancelOnRetry: true },
  )
  expect(requests).toHaveLength(1)
  expect(result.status).toBe('aborted')
  expect(events.find((e) => e.type === 'model_retry')).toMatchObject({ delayMs: 30000 })
  expect(events.filter((e) => e.type === 'run_end')).toHaveLength(1)
})

it('已经输出文本后流中断不会重放前缀或提交历史', async () => {
  const { requests, events, result, history } = await runRequests((res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(chunk({ role: 'assistant', content: '部分回答' }))
    res.end('data: {"error":{"message":"connection reset","code":"ECONNRESET"}}\n\n')
  })
  expect(requests).toHaveLength(1)
  expect(events.filter((e) => e.type === 'text_delta')).toHaveLength(1)
  expect(result.status).toBe('failed')
  expect(history).toEqual([])
})

it('服务商回显密钥片段、终端控制字符和多行堆栈时只展示安全摘要', async () => {
  const { result } = await runRequests((res) =>
    failure(res, 401, '\x1b[31mIncorrect API key provided: partial-secret\nprivate-stack'),
  )
  expect(result.error).toContain('Incorrect API key provided [已隐藏]')
  expect(result.error).not.toMatch(/partial-secret|private-stack|\[31m/)
})
