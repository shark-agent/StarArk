import type { ProviderErrorCode } from '../types/agent'
import { callProviderChat, type ChatResult } from './desktopApi'

export interface ClassifiedProviderError {
  code: ProviderErrorCode
  retryable: boolean
  userMessage: string
  hint: string
  retryAfterMs?: number
}

/**
 * Strip HTML tags from reverse-proxy error pages (e.g. Cloudflare 502/504)
 * so raw HTML does not pollute chat bubbles.
 */
export function sanitizeUpstreamSnippet(raw: string, maxLen = 220): string {
  const cleaned = /<!doctype|<html|<body|<head/i.test(raw)
    ? raw.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    : raw.replace(/\s+/g, ' ').trim()
  return cleaned.slice(0, maxLen)
}

/**
 * Normalize upstream provider errors (HTTP status + OpenAI/Anthropic/Gemini/Ollama payloads)
 * into user-facing Chinese messages and retry policies.
 */
export function classifyProviderError(
  status: number,
  rawMessage: string,
  explicitCode?: ProviderErrorCode,
  retryAfterMs?: number,
): ClassifiedProviderError {
  const lower = rawMessage.toLowerCase()
  const snippet = sanitizeUpstreamSnippet(rawMessage)

  // Billing / hard quota exhaustion should fail fast rather than spin on 429 retries
  if (
    explicitCode === 'quota_exceeded' ||
    /insufficient_quota|exceeded your current quota|billing|credit balance|quota.*exhausted|余额不足|欠费|额度已用尽/.test(lower)
  ) {
    return {
      code: 'quota_exceeded',
      retryable: false,
      userMessage: `账户配额或余额不足 (${status || 'Quota'})：${snippet}`,
      hint: '请检查该供应商控制台余额或配额，或在「设置中心」切换其他可用供应商/模型。',
    }
  }

  if (
    explicitCode === 'auth_failed' ||
    status === 401 ||
    status === 403 ||
    /invalid_api_key|incorrect api key|authentication_error|unauthenticated|unauthorized|permission_denied|api key.*invalid/.test(lower)
  ) {
    return {
      code: 'auth_failed',
      retryable: false,
      userMessage: `鉴权失败 (HTTP ${status || 401})：API Key 无效、过期或无权访问当前模型。`,
      hint: '请打开「设置中心 → 模型与引擎」核对 API Key 与 Base URL，点击「测试连通性」验证。',
    }
  }

  if (
    explicitCode === 'context_overflow' ||
    /context_length_exceeded|maximum context length|too many tokens|prompt is too long|max_tokens|token limit|exceeds the context|input length.*exceed/.test(lower)
  ) {
    return {
      code: 'context_overflow',
      retryable: false,
      userMessage: `上下文长度超出模型限制：${snippet}`,
      hint: '建议开启新对话继续，或使用上下文窗口更大的模型。',
    }
  }

  if (
    explicitCode === 'model_not_found' ||
    status === 404 ||
    /model_not_found|model .* does not exist|unknown model|not_found_error/.test(lower)
  ) {
    return {
      code: 'model_not_found',
      retryable: false,
      userMessage: `模型或接口路径不可用 (HTTP ${status || 404})：${snippet}`,
      hint: '请在设置中重新「拉取模型列表」确认模型 ID，并检查渠道 Base URL 是否正确。',
    }
  }

  if (
    explicitCode === 'rate_limit' ||
    status === 429 ||
    /rate_limit|too many requests|requests per min|tokens per min|resource_exhausted|rpm|tpm|限流|并发超限/.test(lower)
  ) {
    return {
      code: 'rate_limit',
      retryable: true,
      retryAfterMs,
      userMessage: `模型供应商触发限流 (HTTP ${status || 429})：${snippet}`,
      hint: '已自动执行退避重试；若频繁限流可切换备用供应商或降低并发/单轮体积。',
    }
  }

  if (
    explicitCode === 'server_overloaded' ||
    [500, 502, 503, 504, 529].includes(status) ||
    /overloaded|bad gateway|service unavailable|gateway timeout|internal server error|capacity|temporarily unavailable/.test(lower)
  ) {
    return {
      code: 'server_overloaded',
      retryable: true,
      retryAfterMs,
      userMessage: `供应商服务端繁忙或网关异常 (HTTP ${status || 503})：${snippet}`,
      hint: '属于上游临时抖动，通常稍等片刻即可恢复。',
    }
  }

  if (
    explicitCode === 'timeout' ||
    status === 408 ||
    /timeout|timed out|abort|etimedout|deadline exceeded/.test(lower)
  ) {
    return {
      code: 'timeout',
      retryable: true,
      userMessage: `请求上游模型超时：${snippet}`,
      hint: '网络延迟较高或推理耗时过长，可重试或改用响应更快的模型。',
    }
  }

  if (
    explicitCode === 'network' ||
    status === 0 ||
    /fetch failed|econnrefused|econnreset|enotfound|network|socket hang up|connection reset/.test(lower)
  ) {
    return {
      code: 'network',
      retryable: true,
      userMessage: `无法连接到模型服务：${snippet}`,
      hint: '请检查本地网络、代理或 Ollama 服务是否已启动。',
    }
  }

  if (status === 400) {
    return {
      code: 'bad_request',
      retryable: false,
      userMessage: `请求参数被供应商拒绝 (HTTP 400)：${snippet}`,
      hint: '部分接口不支持特定参数或消息格式，请检查模型配置或推理强度。',
    }
  }

  return {
    code: explicitCode ?? 'unknown',
    retryable: false,
    userMessage: snippet || '调用上游模型失败',
    hint: '请查看右侧/设置中的模型连通性状态，或点击重试。',
  }
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve(false)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Trim middle tool output messages when hitting upstream context_length_exceeded
 * while preserving the user goal and the latest exchange.
 */
export function compactConversationForContextLimit<T extends { role: 'user' | 'assistant'; content: string }>(
  messages: T[],
): T[] {
  if (messages.length <= 4) {
    return messages.map((m, idx) =>
      idx === messages.length - 1 ? m : { ...m, content: m.content.slice(0, 6000) },
    )
  }
  const head = messages.slice(0, 1)
  const tail = messages.slice(-3)
  const middle = messages.slice(1, -3).map((m) => ({
    ...m,
    content:
      m.content.length > 420
        ? `${m.content.slice(0, 260)}\n...[中间上下文因超出模型 Token 上限已自动精简 ${m.content.length - 260} 字]`
        : m.content,
  }))
  return [...head, ...middle, ...tail]
}

export async function callProviderChatWithRetry(
  params: Parameters<typeof callProviderChat>[0] & {
    maxRetries?: number
    onRetryNotice?: (msg: string) => void
  },
): Promise<ChatResult & { classified?: ClassifiedProviderError }> {
  const { maxRetries = 3, onRetryNotice, ...reqParams } = params
  let currentMessages = reqParams.messages
  let compactedOnce = false

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (reqParams.signal?.aborted) {
      return { ok: false, status: 0, latencyMs: 0, content: '', message: '请求已取消' }
    }

    let res: ChatResult
    try {
      res = await callProviderChat({ ...reqParams, messages: currentMessages })
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        return { ok: false, status: 0, latencyMs: 0, content: '', message: '请求已取消' }
      }
      res = {
        ok: false,
        status: 0,
        latencyMs: 0,
        content: '',
        message: e instanceof Error ? e.message : String(e),
        errorCode: 'network',
        retryable: true,
      }
    }

    if (reqParams.signal?.aborted || res.message === '请求已取消') {
      return { ok: false, status: 0, latencyMs: 0, content: '', message: '请求已取消' }
    }

    if (res.ok) return res

    const classified = classifyProviderError(res.status, res.message, res.errorCode, res.retryAfterMs)

    if (classified.code === 'context_overflow' && currentMessages && !compactedOnce) {
      compactedOnce = true
      currentMessages = compactConversationForContextLimit(currentMessages)
      onRetryNotice?.('上下文超出模型上限，已自动精简中间工具输出并重试…')
      continue
    }

    if (classified.retryable && attempt < maxRetries) {
      const baseDelay = classified.retryAfterMs
        ? Math.min(Math.max(classified.retryAfterMs, 1000), 20000)
        : Math.min(1500 * 2 ** attempt, 12000)
      const jitter = Math.round(Math.random() * 450)
      const waitMs = baseDelay + jitter
      const label =
        classified.code === 'rate_limit'
          ? `上游限流 (${res.status || 429})`
          : classified.code === 'server_overloaded'
            ? `上游繁忙 (${res.status || 503})`
            : '网络/超时抖动'
      onRetryNotice?.(`${label}，${(waitMs / 1000).toFixed(1)}s 后自动重试 (${attempt + 1}/${maxRetries})…`)
      const keptGoing = await abortableSleep(waitMs, reqParams.signal)
      if (!keptGoing) {
        return { ok: false, status: 0, latencyMs: 0, content: '', message: '请求已取消' }
      }
      continue
    }

    return {
      ...res,
      errorCode: classified.code,
      retryable: classified.retryable,
      message: `${classified.userMessage}\n建议：${classified.hint}`,
      classified,
    }
  }

  return { ok: false, status: 0, latencyMs: 0, content: '', message: '重试次数已耗尽，请稍后再试' }
}
