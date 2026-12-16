import {
  type AssistantMessage,
  isContextOverflow,
  isRetryableAssistantError,
  type ProviderResponse,
  retryDelayMs,
} from '@earendil-works/pi-ai'

const maxWaitMs = 60_000
const retryableStatus = new Set([408, 409, 429, 500, 502, 503, 504, 520, 524, 525, 529])
const permanentFailure =
  /insufficient_quota|billing|quota exceeded|exceeded your current quota|out of budget|usage_limit_exceeded|insufficient balance|余额不足|额度耗尽|context_length_exceeded|invalid_api_key/i
const transportFailure =
  /timeout|timed out|network error|fetch failed|socket hang up|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|EPIPE/i

function retryAfter(headers: Record<string, string>) {
  const ms = headers['retry-after-ms']
  if (ms && Number.isFinite(Number(ms))) return Number(ms)
  const value = headers['retry-after']
  if (!value) return undefined
  const seconds = Number(value)
  return Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now()
}

export function retryDelay(
  retry: number,
  status: number | undefined,
  raw: string,
  response?: ProviderResponse,
  reply?: AssistantMessage,
): number | undefined {
  const headers = response?.headers ?? {}
  if (headers['x-should-retry'] === 'false' || permanentFailure.test(raw)) return
  if (reply && isContextOverflow(reply)) return
  if (status !== undefined) {
    if (!retryableStatus.has(status)) return
  } else if (reply ? !isRetryableAssistantError(reply) : !transportFailure.test(raw)) {
    return
  }

  // 不提前重试服务商要求的长等待，直接返回原错误。
  const wait = retryAfter(headers)
  if (wait !== undefined && Number.isFinite(wait) && wait >= 0) {
    if (wait > maxWaitMs) return
    return Math.ceil(wait)
  }
  const base = retryDelayMs({ baseDelayMs: 1000, maxAgentDelayMs: 8000 }, retry)
  return Math.round(base * (0.8 + Math.random() * 0.2))
}
