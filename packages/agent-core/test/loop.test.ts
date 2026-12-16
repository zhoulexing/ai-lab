import {
  fauxToolCall as call,
  fauxText,
  type Message,
  fauxAssistantMessage as reply,
} from '@earendil-works/pi-ai'
import { obj } from '@earendil-works/pi-schema'
import { expect, it, vi } from 'vitest'
import { type AgentEvent, createAgent, defineTool } from '../src/index.js'
import { echo, scripted } from './fixture.js'

it('按调用 ID 回填一批工具结果，只把最终回答作为 text，累计各步用量', async () => {
  let seen: Message[] = []
  const events: AgentEvent[] = []
  const model = scripted(
    reply(
      [
        fauxText('开始查询'),
        call('echo', { text: '甲' }, { id: 'a' }),
        call('echo', { text: '乙' }, { id: 'b' }),
      ],
      { stopReason: 'toolUse' },
    ),
    (context) => {
      seen = context.messages
      return reply('两条')
    },
  )
  const session = createAgent({ ...model, tools: [echo] }).createSession()
  const result = await session.run('查询', { onEvent: (event) => events.push(event) })

  expect(result).toMatchObject({ status: 'completed', text: '两条', steps: 2 })
  expect(seen.slice(-3)).toMatchObject([
    { role: 'assistant', content: [{ text: '开始查询' }, { id: 'a' }, { id: 'b' }] },
    { role: 'toolResult', toolCallId: 'a', isError: false, content: [{ text: '"甲"' }] },
    { role: 'toolResult', toolCallId: 'b', isError: false, content: [{ text: '"乙"' }] },
  ])
  const tokens = events.filter((e) => e.type === 'model_end').map((e) => e.tokens)
  expect(tokens).toHaveLength(2)
  expect(result.usage.totalTokens).toBe(tokens.reduce((a, b) => a + b))
  expect(events.map((e) => e.type).filter((type) => type !== 'text_delta')).toEqual([
    'run_start',
    'step_start',
    'model_end',
    'tool_start',
    'tool_end',
    'tool_start',
    'tool_end',
    'step_end',
    'step_start',
    'model_end',
    'step_end',
    'run_end',
  ])
})

it('未知工具、非法参数和执行异常可恢复，模型能继续修正', async () => {
  const broken = defineTool({
    name: 'broken',
    description: '模拟异常',
    parameters: obj({}),
    execute: () => {
      throw new Error('internal-only')
    },
  })
  let seen: Message[] = []
  const model = scripted(
    reply([call('missing', {}), call('echo', {}), call('broken', {})], { stopReason: 'toolUse' }),
    reply(call('echo', { text: 'ok' }), { stopReason: 'toolUse' }),
    (context) => {
      seen = context.messages
      return reply('成功')
    },
  )
  const session = createAgent({ ...model, tools: [echo, broken] }).createSession()
  expect(await session.run('重试')).toMatchObject({ status: 'completed', steps: 3 })
  const results = seen.filter((item) => item.role === 'toolResult')
  expect(results.map((r) => r.isError)).toEqual([true, true, true, false])
  expect(JSON.stringify(results)).not.toContain('internal-only')
})

it('同一批调用 ID 重复时不执行任何工具', async () => {
  const execute = vi.fn(() => true)
  const tool = defineTool({ name: 'test', description: 'test', parameters: obj({}), execute })
  const first = call('test', {}, { id: 'same' })
  const model = scripted(reply([first, first], { stopReason: 'toolUse' }))
  const result = await createAgent({ ...model, tools: [tool] })
    .createSession()
    .run('测试')
  expect(result.status).toBe('failed')
  expect(execute).not.toHaveBeenCalled()
})

it('耗尽步数时不执行无法回填的最后一批工具', async () => {
  const execute = vi.fn(() => true)
  const tool = defineTool({ name: 'test', description: 'test', parameters: obj({}), execute })
  const again = reply(call('test', {}), { stopReason: 'toolUse' })
  const model = scripted(again, again)
  const session = createAgent({ ...model, tools: [tool], maxSteps: 2 }).createSession()
  expect(await session.run('继续')).toMatchObject({ status: 'step_limit', steps: 2 })
  expect(execute).toHaveBeenCalledTimes(1)
})

it('启动时拒绝重名工具和非法步数', () => {
  expect(() => createAgent({ ...scripted(), tools: [echo, echo] })).toThrow('重复')
  expect(() => createAgent({ ...scripted(), maxSteps: 0 })).toThrow('maxSteps')
})

it.each([
  ['length', 'truncated'],
  ['aborted', 'aborted'],
  ['error', 'failed'],
  ['toolUse', 'failed'],
] as const)('处理模型终止原因 %s', async (stopReason, status) => {
  const model = scripted(reply('部分内容', { stopReason }))
  const session = createAgent(model).createSession()
  expect((await session.run('测试')).status).toBe(status)
})

it('首次连接超时没有 HTTP 状态码也能恢复，重试不消耗额外步骤', async () => {
  const events: AgentEvent[] = []
  const timeout = reply('', {
    stopReason: 'error',
    errorMessage: 'Connection timed out (ETIMEDOUT)',
  })
  const model = scripted(timeout, reply('ok'))
  const session = createAgent({ ...model, maxSteps: 1 }).createSession()
  const result = await session.run('问题', { onEvent: (event) => events.push(event) })
  expect(events.find((e) => e.type === 'model_retry')).toMatchObject({
    retry: 1,
    error: expect.stringContaining('ETIMEDOUT'),
  })
  expect(result).toMatchObject({ status: 'completed', steps: 1, text: 'ok' })
  expect(session.snapshot()).toHaveLength(2)
})
