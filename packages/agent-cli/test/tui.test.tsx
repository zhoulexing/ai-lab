import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import { cleanup, render } from 'ink-testing-library'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bootstrap } from '../src/bootstrap.js'
import { listSessions, sessionStore } from '../src/sessions.js'
import { App } from '../src/tui/App.js'
import { markdown } from '../src/tui/components/Markdown.js'
import { messageLines } from '../src/tui/components/MessageList.js'
import { promptLines } from '../src/tui/components/PromptInput.js'
import { initialState, reducer } from '../src/tui/state/reducer.js'

let home: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ai-tui-'))
  vi.stubEnv('AI_LAB_HOME', home)
  const settings = {
    defaultModel: 'openai/gpt-4.1-mini',
    providers: { openai: { apiKey: 'offline-only', models: ['gpt-4.1-mini', 'gpt-4.1'] } },
  }
  writeFileSync(join(home, 'config.json'), JSON.stringify(settings), { mode: 0o600 })
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

// 使用真实启动配置和隔离会话目录，只测试本地命令，不提交模型请求。
async function terminal(options: Parameters<typeof bootstrap>[0] = {}) {
  const initial = await bootstrap(options)
  const view = render(<App initial={initial} options={options} />)
  const frame = () => stripVTControlCharacters(view.lastFrame() ?? '')
  async function keys(...inputs: string[]) {
    for (const input of inputs) {
      view.stdin.write(input)
      await wait(35)
    }
  }
  await wait(35)
  return { frame, keys }
}

it('禁用工具后新建会话仍然保持禁用', async () => {
  const { frame, keys } = await terminal({ disabledTools: ['Read'] })
  await keys('/new', '\r', '/tools', '\r')
  expect(frame()).toContain('当前会话未启用工具')
})

it('Tab 补全、切换模型，失败时保留原会话且不泄露密钥', async () => {
  const { frame, keys } = await terminal()
  expect(frame()).toContain('AI Lab')
  await keys('/m', '\t', '\r')
  expect(frame()).toContain('当前 · 默认')
  expect(frame()).not.toContain('offline-only')
  await keys('\x1b[B', '\r')
  expect(frame()).toContain('gpt-4.1')
  expect(frame()).not.toContain('gpt-4.1-mini')
  await keys('/model unknown', '\r')
  expect(frame()).toContain('未找到指定模型')
  expect(frame()).toContain('gpt-4.1')
  expect((await bootstrap({})).info.model).toBe('gpt-4.1-mini')
})

it('恢复历史并翻页，清屏不删除文件', async () => {
  const id = crypto.randomUUID()
  const content = Array.from({ length: 36 }, (_, i) => `历史问题-${i}`).join('\n')
  sessionStore(id).save([{ role: 'user', content, timestamp: 1 }])
  const { frame, keys } = await terminal()
  await keys('/resume', '\r')
  expect(frame()).toContain('恢复会话')
  await keys('\r')
  expect(frame()).toContain('历史问题-35')
  expect(frame()).not.toContain('历史问题-0')
  await keys('\x1b[5~', '\x1b[5~')
  expect(frame()).toContain('历史问题-0')
  await keys('/clear', '\r')
  expect(frame()).toContain('AI Lab')
  expect(frame()).not.toContain('历史问题')
  expect(listSessions().map((item) => item.id)).toEqual([id])
})

it('多行粘贴不会自动提交，历史选择保留草稿和组合表情', async () => {
  const { frame, keys } = await terminal()
  await keys('/tools', '\r', '\x1b[200~中文\n草稿👩‍💻\x1b[201~')
  expect(frame()).toContain('Read')
  expect(frame()).toContain('中文')
  expect(frame()).toContain('草稿👩‍💻')
  await keys('\x1b[A')
  expect(frame()).toContain('/tools')
  await keys('\x1b[B', '\x7f')
  expect(frame()).toContain('草稿')
  expect(frame()).not.toContain('👩')
  await keys('\x03')
  expect(frame()).toContain('输入问题')
  expect(promptLines('中👩‍💻a', '', 4, 3)).toMatchObject({ row: 1, column: 1 })
})

it('重试时展示原因、等待时间和进度，失败后保留最终请求 ID', async () => {
  let state = initialState(await bootstrap({}))
  state = reducer(state, { type: 'start', prompt: '查询' })
  state = reducer(state, {
    type: 'event',
    elapsed: 10,
    message: { type: 'retry', retry: 1, maxRetries: 2, delayMs: 800, error: 'HTTP 503' },
  })
  expect(state.status).toBe('retrying')
  expect(state.messages.at(-1)?.content).toBe('HTTP 503 · 800 ms 后重试 (1/2)')
  state = reducer(state, {
    type: 'event',
    elapsed: 900,
    message: {
      type: 'result',
      sessionId: state.info.sessionId,
      status: 'failed',
      steps: 1,
      usage: state.usage,
      result: '',
      error: 'HTTP 401 · 请求 ID req_final',
    },
  })
  expect(state.status).toBe('idle')
  expect(state.messages.at(-2)).toEqual({ type: 'error', content: 'HTTP 401 · 请求 ID req_final' })
})

it('流式文本合并、工具详情折叠和中断后可继续输入', async () => {
  let state = initialState(await bootstrap({}))
  state = reducer(state, { type: 'start', prompt: '查询' })
  for (const content of ['你好', '世界']) {
    state = reducer(state, { type: 'event', message: { type: 'assistant', content }, elapsed: 1 })
  }
  expect(state.messages.at(-1)?.content).toBe('你好世界')
  const tool = { toolCallId: 'one', name: 'Read' }
  state = reducer(state, {
    type: 'event',
    elapsed: 2,
    message: { type: 'tool_use', ...tool, input: { path: 'README.md' } },
  })
  state = reducer(state, {
    type: 'event',
    elapsed: 3,
    message: { type: 'tool_result', ...tool, status: 'ok', content: '文件内容' },
  })
  expect(messageLines(state.messages, 60, false).join('')).not.toContain('文件内容')
  expect(messageLines(state.messages, 60, true).join('')).toContain('文件内容')
  state = reducer(state, {
    type: 'event',
    elapsed: 4,
    message: {
      type: 'result',
      sessionId: state.info.sessionId,
      status: 'aborted',
      steps: 1,
      usage: state.usage,
      result: '',
    },
  })
  expect(state.status).toBe('idle')
  expect(state.messages.at(-2)?.content).toContain('已中断')
})

it('渲染 Markdown 表格、列表和代码，过滤不可信的终端控制字符', () => {
  const text = [
    '# 标题',
    '',
    '- **重点**',
    '',
    '|文件|行数|',
    '|---|---|',
    '|源码|20|',
    '',
    '```ts',
    'const x = 1',
    '```',
    '\x1b[2J尾部\x07',
  ].join('\n')
  const output = stripVTControlCharacters(markdown(text))
  expect(output).toContain('• 重点')
  expect(output).toContain('源码 │ 20')
  expect(output).toContain('│ const x = 1')
  expect(output).toContain('尾部')
  expect(markdown(text)).not.toContain('\x1b[2J')
  expect(output).not.toContain('\x07')
})

it('恢复会话时显示回答与工具状态，不展示思考块，跳过损坏和其他目录的记录', async () => {
  const id = crypto.randomUUID()
  sessionStore(id).save([])
  const saved = {
    version: 1,
    revision: crypto.randomUUID(),
    cwd: process.cwd(),
    messages: [
      { role: 'user', content: '读取 README.md' },
      {
        role: 'assistant',
        api: 'openai-responses',
        model: 'gpt-4.1-mini',
        provider: 'openai',
        usage: { totalTokens: 200 },
        content: [
          { type: 'thinking', thinking: 'hidden-reasoning' },
          { type: 'toolCall', id: 'call', name: 'Read', arguments: { path: 'README.md' } },
        ],
      },
      {
        role: 'toolResult',
        toolName: 'Read',
        toolCallId: 'call',
        isError: false,
        content: [{ type: 'text', text: '文件原文' }],
      },
      {
        role: 'assistant',
        api: 'openai-responses',
        model: 'gpt-4.1-mini',
        provider: 'openai',
        usage: { totalTokens: 300 },
        content: [{ type: 'text', text: '这是一个 TypeScript 项目' }],
      },
    ],
  }
  const path = (id: string) => join(home, 'sessions', `${id}.json`)
  writeFileSync(path(id), JSON.stringify(saved))
  writeFileSync(path(crypto.randomUUID()), JSON.stringify({ ...saved, cwd: '/another/dir' }))
  writeFileSync(path(crypto.randomUUID()), 'bad json')
  expect(listSessions().map((item) => item.id)).toEqual([id])
  const { frame, keys } = await terminal()
  await keys(`/resume ${id}`, '\r')
  expect(frame()).toContain('这是一个 TypeScript 项目')
  expect(frame()).toContain('Read')
  expect(frame()).not.toContain('文件原文')
  await keys('\x0f')
  expect(frame()).toContain('文件原文')
  expect(frame()).not.toContain('hidden-reasoning')
})
