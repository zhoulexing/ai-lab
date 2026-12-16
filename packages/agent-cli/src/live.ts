import {
  type Api,
  createProvider,
  envApiKeyAuth,
  InMemoryCredentialStore,
  type Model,
} from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'
import { readSettings, selectModel } from './settings.js'

const protocols = {
  'openai-responses': openAIResponsesApi,
  'openai-completions': openAICompletionsApi,
  'anthropic-messages': anthropicMessagesApi,
}

export async function liveModel(providerName?: string, modelId?: string) {
  const settings = readSettings()
  const { provider, id, config } = selectModel(settings, providerName, modelId)
  const credentials = new InMemoryCredentialStore()
  const key = config.apiKey
  if (key) {
    await credentials.modify(provider, async () => ({ type: 'api_key', key }))
  }

  const models = builtinModels({ credentials })
  const builtin = models.getModel(provider, id)
  if (config.baseUrl || config.api) {
    // 自定义地址只能使用这个服务商显式配置的密钥，不能转发环境中的其他密钥。
    if (!key) throw new Error('指定服务地址或协议时需要在服务商配置里填写 apiKey。')
    const baseUrl = config.baseUrl ?? builtin?.baseUrl
    const api = config.api ?? builtin?.api
    if (!baseUrl || !api || !Object.hasOwn(protocols, api)) {
      throw new Error('请在服务商配置中指定 baseUrl 和支持的 api 协议。')
    }

    if (!builtin && !config.models) throw new Error('自定义模型需要在 models 列表中显式声明。')
    const model: Model<Api> = {
      ...(builtin?.api === api ? builtin : undefined),
      provider,
      id,
      baseUrl,
      api,
      name: builtin?.name ?? id,
      input: builtin?.input ?? ['text'],
      reasoning: builtin?.reasoning ?? false,
      contextWindow: builtin?.contextWindow ?? 8192,
      maxTokens: builtin?.maxTokens ?? 2048,
      cost: builtin?.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }
    models.setProvider(
      createProvider({
        id: provider,
        baseUrl,
        models: [model],
        auth: { apiKey: envApiKeyAuth(provider, []) },
        api: protocols[api as keyof typeof protocols](),
      }),
    )
  }

  const model = models.getModel(provider, id)
  if (!model) throw new Error('pi-ai 未找到指定模型，请检查配置中的模型 ID 或服务地址。')
  if (!(await models.checkAuth(provider)))
    throw new Error('请在 config.json 的服务商配置中填写 apiKey。')
  return { models, model, contextWindow: builtin?.contextWindow, maxRetries: settings.maxRetries }
}
