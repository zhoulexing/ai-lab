import {
  fauxToolCall,
  fauxAssistantMessage as reply,
  type TranscriptContext,
} from '@earendil-works/pi-ai'
import { obj } from '@earendil-works/pi-schema'
import { expect, it } from 'vitest'
import { type AgentEvent, createAgent, defineTool } from '../src/index.js'
import { scripted } from './fixture.js'

function users(context: TranscriptContext) {
  return context.messages.filter((m) => m.role === 'user').map((m) => m.content)
}

it('只在同一会话保留已完成的轮次，失败后可以继续', async () => {
  const history = (context: TranscriptContext) => reply(users(context).join('/'))
  const model = scripted(reply('收到'), reply('', { stopReason: 'error' }), history, history)
  const agent = createAgent(model)
  const session = agent.createSession()
  await session.run('一')
  await session.run('失败')
  expect((await session.run('二')).text).toBe('一/二')
  expect((await agent.createSession().run('三')).text).toBe('三')
})

it('同一会话拒绝并发，启动前取消不消耗模型响应', async () => {
  const session = createAgent(scripted(reply('ok'))).createSession()
  const stopped = await session.run('取消', { signal: AbortSignal.abort() })
  expect(stopped).toMatchObject({ status: 'aborted', steps: 0 })
  const first = session.run('开始')
  await expect(session.run('并发')).rejects.toThrow('正在运行')
  expect((await first).text).toBe('ok')
})

it('文本流中取消只产生一次终态，不把部分消息带入下一轮', async () => {
  const controller = new AbortController()
  const events: AgentEvent[] = []
  const model = scripted(reply('正在生成的文字'), (ctx) => reply(users(ctx).join('/')))
  const session = createAgent(model).createSession()
  const result = await session.run('中断', {
    signal: controller.signal,
    onEvent(event) {
      events.push(event)
      if (event.type === 'text_delta') controller.abort()
    },
  })
  expect(result.status).toBe('aborted')
  expect(events.filter((e) => e.type === 'run_end')).toHaveLength(1)
  expect((await session.run('新问题')).text).toBe('新问题')
})

it('工具忽略取消信号时停止等待，跳过后续工具，不提交残缺的工具调用', async () => {
  const controller = new AbortController()
  let calls = 0
  const tool = defineTool({
    name: 'wait',
    description: '模拟阻塞',
    parameters: obj({}),
    execute() {
      calls++
      controller.abort()
      return new Promise<never>(() => {})
    },
  })
  const model = scripted(
    reply([fauxToolCall('wait', {}), fauxToolCall('wait', {})], { stopReason: 'toolUse' }),
    (ctx) => reply(users(ctx).join('/')),
  )
  const session = createAgent({ ...model, tools: [tool] }).createSession()
  expect((await session.run('等待', { signal: controller.signal })).status).toBe('aborted')
  expect(calls).toBe(1)
  expect((await session.run('重新开始')).text).toBe('重新开始')
})
