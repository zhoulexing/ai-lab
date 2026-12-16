import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bootstrap } from '../src/bootstrap.js'
import { parseCommand } from '../src/config.js'
import { liveModel } from '../src/live.js'
import { readSettings } from '../src/settings.js'

let dir: string
let file: string
const settings = {
  defaultModel: 'openai/gpt-4.1-mini',
  providers: {
    openai: { apiKey: 'test-only', models: ['gpt-4.1-mini', 'gpt-4.1'] },
    deepseek: { apiKey: 'other-test', models: ['deepseek-flash'] },
    local: {
      apiKey: 'local-only',
      api: 'openai-completions',
      baseUrl: 'http://127.0.0.1:1234/v1',
      models: ['org/model'],
    },
  },
}

function write(data: unknown) {
  writeFileSync(file, JSON.stringify(data), { mode: 0o600 })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ai-config-'))
  vi.stubEnv('AI_LAB_HOME', dir)
  vi.stubEnv('OPENAI_API_KEY', 'environment-only')
  file = join(dir, 'config.json')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

it('模型与密钥都取自同一个配置，参数只覆盖本次选择', async () => {
  write(settings)
  const { model, models } = await liveModel()
  expect(model.id).toBe('gpt-4.1-mini')
  expect((await models.getAuth(model))?.auth.apiKey === 'test-only').toBe(true)
  expect((await liveModel(undefined, 'gpt-4.1')).model.id).toBe('gpt-4.1')
  expect((await liveModel('deepseek', 'deepseek-flash')).model.provider).toBe('deepseek')
  expect((await liveModel(undefined, 'deepseek/deepseek-flash')).model.id).toBe('deepseek-flash')
  expect((await liveModel()).model.id).toBe('gpt-4.1-mini')
  write({ ...settings, defaultModel: 'deepseek/deepseek-flash' })
  expect((await liveModel()).model.id).toBe('deepseek-flash')
})

it('支持自定义服务地址和带斜线的模型 ID，使用服务商专属凭证', async () => {
  write({ ...settings, defaultModel: 'local/org/model' })
  const { model, models } = await liveModel()
  expect(model).toMatchObject({
    provider: 'local',
    id: 'org/model',
    baseUrl: settings.providers.local.baseUrl,
    api: 'openai-completions',
  })
  expect((await models.getAuth(model))?.auth.apiKey === 'local-only').toBe(true)
})

it('自定义地址不得使用环境中的默认密钥', async () => {
  write({
    defaultModel: 'openai/gpt-4.1',
    providers: { openai: { baseUrl: 'https://example.invalid/v1' } },
  })
  await expect(liveModel()).rejects.toThrow('apiKey')
})

it('没有有效默认模型就报错，不读取旧路径，不回显密钥', async () => {
  await expect(liveModel()).rejects.toThrow('config.json')
  write({ providers: settings.providers })
  await expect(liveModel()).rejects.toThrow('defaultModel')
  write({ ...settings, credentialsFile: 'old.json' })
  expect(readSettings).toThrow('顶层字段')
  writeFileSync(file, '{"apiKey":"private-value"')
  expect(readSettings).toThrow(/^无法读取 config.json，请检查文件权限和 JSON 格式。$/)
  write(settings)
  if (process.platform !== 'win32') {
    chmodSync(file, 0o644)
    expect(readSettings).toThrow('600')
  }
})

it('未知模型、错误协议和未配置的服务商不会发起请求', async () => {
  write(settings)
  await expect(liveModel('missing', 'id')).rejects.toThrow('服务商')
  await expect(liveModel(undefined, 'other')).rejects.toThrow('models')
  await expect(liveModel('deepseek')).rejects.toThrow('--model')
  write({ ...settings, providers: { openai: { api: 'bad' } } })
  expect(readSettings).toThrow('providers.openai.api')
})

it('默认加载内置工具，显式允许列表替换默认值，禁用项始终优先', async () => {
  write(settings)
  async function tools(...args: string[]) {
    return (await bootstrap(parseCommand(args).options)).info.tools
  }
  expect(await tools()).toEqual(['Read'])
  expect(await tools('--disabled-tools', 'Read')).toEqual([])
  expect(await tools('--allowed-tools', 'Read')).toEqual(['Read'])
  expect(await tools('--allowed-tools', 'Read', '--disabled-tools', 'Read')).toEqual([])
  await expect(tools('--allowed-tools', 'Unknown')).rejects.toThrow('未注册')
  expect((await bootstrap({ allowedTools: [] })).info.tools).toEqual([])
  await expect(tools('--disabled-tools', 'Raed')).rejects.toThrow('未注册')
})
