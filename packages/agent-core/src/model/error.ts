import { stripVTControlCharacters } from 'node:util'
import type { ProviderResponse } from '@earendil-works/pi-ai'
import type { AgentConfig } from '../agent/config.js'

export interface ModelError {
  provider: string
  model: string
  attempts: number
  message: string
  status?: number
  requestId?: string
}

export class ModelRequestError extends Error {
  constructor(readonly details: ModelError) {
    const { provider, model, attempts, status, requestId, message } = details
    const parts = [
      `模型请求失败 (${provider}/${model})`,
      status && `HTTP ${status}`,
      message,
      requestId && `请求 ID ${requestId}`,
      attempts > 1 && `已重试 ${attempts - 1} 次`,
    ]
    super(parts.filter(Boolean).join(' · '))
  }
}

// pi-ai 有时会在状态码后附带 JSON 响应体。只提取错误字段，丢弃请求、堆栈和元数据。
function providerMessage(raw: string) {
  const start = raw.indexOf('{')
  if (/^\s*(?:\[\s*["{\]]|<html|<!doctype html)/i.test(raw)) return ''
  if (start < 0) return raw
  try {
    const body = JSON.parse(raw.slice(start, raw.lastIndexOf('}') + 1))
    const error = body?.error ?? body
    if (typeof error === 'string') return error
    const code = error?.code ?? error?.type
    return [code, error?.message].filter((item) => typeof item === 'string').join(' · ')
  } catch {
    return raw.slice(0, start)
  }
}

function redact(value: string, secrets: (string | null | undefined)[]) {
  let text = stripVTControlCharacters(value)
  for (const secret of secrets) {
    if (secret) text = text.replaceAll(secret, '[已隐藏]')
  }
  return (
    text
      .split(/[\r\n]/, 1)[0]
      ?.replace(/[\p{Cc}\p{Cf}]/gu, '')
      .replace(/https?:\/\/\S+/gi, '[URL]')
      .replace(/\b(?:bearer|basic)\s+\S+/gi, '[已隐藏]')
      .replace(
        /\b(authorization|(?:x[-_])?api[-_ ]?key(?: provided)?|access[-_]?token|token|password|secret|cookie)["']?\s*[:=]\s*.+/gi,
        '$1 [已隐藏]',
      )
      .replace(/\bsk-[\w*.-]+/gi, '[已隐藏]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 320) ?? ''
  )
}

function errorStatus(raw: string, response?: ProviderResponse) {
  if (response && response.status >= 400) return response.status
  const match = raw.match(/^(?:(?:[^\n]{1,60} API error \()|HTTP\s+)?([45]\d{2})\b/i)
  return match ? Number(match[1]) : undefined
}

export async function describeFailure(
  config: AgentConfig,
  raw: string,
  response: ProviderResponse | undefined,
  attempts: number,
): Promise<ModelError> {
  const { provider, id: model } = config.model
  const auth = await config.models.getAuth(config.model).catch(() => undefined)
  const secrets = [auth?.auth.apiKey, ...Object.values(auth?.auth.headers ?? {})]
  const status = errorStatus(raw, response)
  const headers = response?.headers
  const id = headers?.['x-request-id'] ?? headers?.['request-id'] ?? headers?.['x-amzn-requestid']
  const requestId = id && /^[\w.:/-]{1,128}$/.test(id) ? redact(id, secrets) : undefined
  const body = raw.replace(/^(?:[^\n]{1,60} API error \([45]\d{2}\):\s*)?(?:[45]\d{2}[: ]+)?/i, '')
  const message = redact(providerMessage(body), secrets)
  return {
    provider,
    model,
    attempts,
    message: message || '服务商未返回错误详情',
    ...(status && { status }),
    ...(requestId && { requestId }),
  }
}
