import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { maxRetriesSchema } from './exec/protocol.js'

const providerName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
const modelName = z.string().regex(/^[^\s/][^\s]*$/)
const endpoint = z.url().refine((value) => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  if (url.username || url.password || url.search || url.hash) return false
  if (url.protocol === 'https:') return true
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
})

const providerSchema = z.strictObject({
  apiKey: z.string().trim().min(1).optional(),
  baseUrl: endpoint.optional(),
  api: z.enum(['openai-responses', 'openai-completions', 'anthropic-messages']).optional(),
  models: z.array(modelName).min(1).optional(),
})

const settingsSchema = z.strictObject({
  maxRetries: maxRetriesSchema.optional(),
  defaultModel: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\/[^\s/][^\s]*$/),
  providers: z.record(providerName, providerSchema),
})

export type Settings = z.infer<typeof settingsSchema>

export function agentHome() {
  const dir = process.env.AI_LAB_HOME || join(homedir(), '.ai-lab')
  if (!isAbsolute(dir)) throw new Error('AI_LAB_HOME 必须是绝对路径。')
  return dir
}

export function readSettings(): Settings {
  const path = join(agentHome(), 'config.json')
  if (!existsSync(path)) throw new Error(`请先创建 ${path}，配置 defaultModel 和 providers。`)
  const file = lstatSync(path)
  if (!file.isFile() || (process.platform !== 'win32' && (file.mode & 0o077) !== 0)) {
    throw new Error('config.json 必须是普通文件，请将权限设为 600。')
  }

  let data: unknown
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // 原始解析错误可能包含密钥片段。
    throw new Error('无法读取 config.json，请检查文件权限和 JSON 格式。')
  }
  const parsed = settingsSchema.safeParse(data)
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') || '顶层字段'
    throw new Error(`config.json 配置无效，请检查 ${field}。`)
  }
  return parsed.data
}

export function selectModel(settings: Settings, provider?: string, model?: string) {
  // 仅按第一个斜杠拆分，兼容带命名空间的模型 ID。
  const split = settings.defaultModel.indexOf('/')
  const defaultProvider = settings.defaultModel.slice(0, split)
  const defaultId = settings.defaultModel.slice(split + 1)
  const prefix = model?.split('/', 1)[0]
  const qualified = model?.includes('/') && prefix && (!provider || provider === prefix)
  const name = qualified ? prefix : (provider ?? defaultProvider)
  const id = qualified ? model.slice(prefix.length + 1) : model

  const config = Object.hasOwn(settings.providers, name) ? settings.providers[name] : undefined
  if (!config) throw new Error('config.json 中未配置该服务商。')
  const modelId = id ?? (name === defaultProvider ? defaultId : undefined)
  if (!modelId) throw new Error('切换服务商时，请同时指定 --model。')
  if (config.models && !config.models.includes(modelId)) {
    throw new Error('在该服务商的 models 列表中未找到指定模型。')
  }
  return { provider: name, id: modelId, config }
}
