import type { AgentThread, ChatTurn, ModelProvider, Skill, TokenUsage, WorkbenchSettings } from '../types/agent'

export const AUTO_COMPACT_RATIO = 0.72

// Cache immutable text values, not mutable turns/threads. Bound both retained UTF-16
// units and entries; oversized tool outputs are scanned without being retained.
const TOKEN_CACHE_MAX_CHARS = 2_000_000
const TOKEN_CACHE_MAX_ENTRIES = 256
const tokenCache = new Map<string, number>()
let tokenCacheChars = 0

/**
 * Estimate token count cleanly across CJK and ASCII/code text.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const cached = tokenCache.get(text)
  if (cached !== undefined) return cached
  let cjk = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0x4e00 && code <= 0x9fff) cjk++
  }
  const rest = text.length - cjk
  const tokens = Math.max(1, Math.ceil(cjk / 1.55 + rest / 3.8))
  if (text.length <= TOKEN_CACHE_MAX_CHARS) {
    // FIFO eviction avoids promoting every cache hit on the rendering hot path.
    while (tokenCache.size >= TOKEN_CACHE_MAX_ENTRIES || tokenCacheChars + text.length > TOKEN_CACHE_MAX_CHARS) {
      const oldest = tokenCache.keys().next().value!
      tokenCache.delete(oldest)
      tokenCacheChars -= oldest.length
    }
    tokenCache.set(text, tokens)
    tokenCacheChars += text.length
  }
  return tokens
}

export function getModelContextLimit(model: string): number {
  const m = model.toLowerCase()
  if (/gemini-2\.5|gemini-2\.0|gemini-1\.5/.test(m)) return 1000000
  if (/claude-3|claude-4|claude-sonnet|claude-opus|claude-haiku/.test(m)) return 200000
  if (/gpt-5|gpt-4\.1|o1|o3|o4|codex/.test(m)) return 200000
  if (/gpt-4o|gpt-4-turbo/.test(m)) return 128000
  if (/deepseek/.test(m)) return 64000
  if (/qwen|llama|mistral|ollama/.test(m)) return 32768
  return 128000
}

export function estimatePromptTokens(
  systemPrompt: string,
  messages: { role: 'user' | 'assistant'; content: string }[],
): number {
  let total = estimateTokens(systemPrompt) + 64
  for (const m of messages) {
    total += estimateTokens(m.content) + 12
  }
  return total
}

export function formatTokenCount(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

/**
 * Automatically compact older tool outputs and long middle turns inside an active
 * Agent loop once context usage crosses AUTO_COMPACT_RATIO of the model limit.
 */
export function autoCompactLoopMessages(
  systemPrompt: string,
  messages: { role: 'user' | 'assistant'; content: string }[],
  maxTokens: number,
): {
  compacted: boolean
  messages: { role: 'user' | 'assistant'; content: string }[]
  beforeTokens: number
  afterTokens: number
  savedTokens: number
  compressedItems: number
} {
  const beforeTokens = estimatePromptTokens(systemPrompt, messages)
  const threshold = Math.floor(maxTokens * AUTO_COMPACT_RATIO)
  if (beforeTokens < threshold || messages.length <= 3) {
    return {
      compacted: false,
      messages,
      beforeTokens,
      afterTokens: beforeTokens,
      savedTokens: 0,
      compressedItems: 0,
    }
  }

  let compressedItems = 0
  const keepTailCount = Math.min(4, Math.max(2, messages.length - 1))
  const cutoff = messages.length - keepTailCount

  const next = messages.map((m, idx) => {
    if (idx === 0) {
      // Keep original user goal intact unless extremely huge (>12k chars)
      if (m.content.length <= 12000) return m
      compressedItems++
      return {
        ...m,
        content: `${m.content.slice(0, 8000)}\n...[首轮超长引用片段已自动裁剪 ${m.content.length - 8000} 字]`,
      }
    }
    if (idx < cutoff && m.content.length > 520) {
      compressedItems++
      const firstLine = m.content.split('\n')[0]?.slice(0, 140) || ''
      const tailSnippet = m.content.slice(-180).replace(/\s+/g, ' ')
      return {
        ...m,
        content: `${firstLine}\n...[上下文自动压缩：已折叠早期步骤 ${m.content.length} 字，末尾摘要：${tailSnippet}]`,
      }
    }
    return m
  })

  let afterTokens = estimatePromptTokens(systemPrompt, next)
  // Second pass if still above threshold: tighten keepTail non-latest messages
  if (afterTokens >= threshold && next.length > 2) {
    for (let i = 1; i < next.length - 1; i++) {
      if (next[i].content.length > 1800) {
        compressedItems++
        const head = next[i].content.slice(0, 900)
        const tail = next[i].content.slice(-450)
        next[i] = {
          ...next[i],
          content: `${head}\n...[已自动节选保留头尾关键输出，省略 ${next[i].content.length - 1350} 字]...\n${tail}`,
        }
      }
    }
    afterTokens = estimatePromptTokens(systemPrompt, next)
  }

  return {
    compacted: compressedItems > 0 && afterTokens < beforeTokens,
    messages: next,
    beforeTokens,
    afterTokens,
    savedTokens: Math.max(0, beforeTokens - afterTokens),
    compressedItems,
  }
}

export interface ThreadContextStats {
  model: string
  systemTokens: number
  historyTokens: number
  draftTokens: number
  totalTokens: number
  maxTokens: number
  percent: number
  compactedTurns: number
}

export function computeThreadContextStats(params: {
  thread: AgentThread
  settings: WorkbenchSettings
  skills: Skill[]
  inputDraft: string
  mentionedFiles: string[]
}): ThreadContextStats {
  const { thread, settings, skills, inputDraft, mentionedFiles } = params
  const model = settings.routes.coding.model || 'default'
  const maxTokens = getModelContextLimit(model)

  const skillObj = thread.skillId ? skills.find((s) => s.id === thread.skillId) : undefined
  const systemBaseChars = 900 + (skillObj ? skillObj.constraints.length + skillObj.promptTemplate.length : 0)
  const systemTokens = Math.ceil(systemBaseChars / 2.2)

  let historyTokens = 0
  let compactedTurns = 0
  for (const m of thread.messages) {
    historyTokens += estimateTokens(m.content) + 12
    if (/已压缩|上下文自动压缩/.test(m.content)) compactedTurns++
    if (m.traces) {
      for (const tr of m.traces) {
        historyTokens += estimateTokens(tr.label + tr.detail)
      }
    }
  }

  const draftTokens = estimateTokens(inputDraft) + mentionedFiles.length * 480
  const totalTokens = systemTokens + historyTokens + draftTokens
  const percent = Math.min(100, Math.round((totalTokens / maxTokens) * 100))

  return {
    model,
    systemTokens,
    historyTokens,
    draftTokens,
    totalTokens,
    maxTokens,
    percent,
    compactedTurns,
  }
}

/**
 * Manually compact older turns on a thread while keeping the latest 2 turns intact.
 */
export function compactThreadMessages(messages: ChatTurn[]): { messages: ChatTurn[]; savedTokens: number } {
  if (messages.length <= 2) return { messages, savedTokens: 0 }
  const cutoff = messages.length - 2
  let savedTokens = 0

  const next = messages.map((m, idx) => {
    if (idx >= cutoff) return m
    let changed = false
    let content = m.content
    if (content.length > 360) {
      const before = estimateTokens(content)
      content = `${content.slice(0, 220).trim()}\n...[历史对话已手动压缩，原 ${m.content.length} 字]`
      savedTokens += Math.max(0, before - estimateTokens(content))
      changed = true
    }
    let traces = m.traces
    if (traces && traces.length > 4) {
      const beforeT = traces.reduce((acc, x) => acc + estimateTokens(x.detail), 0)
      traces = [
        {
          id: `${m.id}-compact-tr`,
          tool: 'list_files',
          label: `已压缩 ${traces.length} 步工具轨迹`,
          detail: traces.map((t) => t.label).slice(0, 6).join(' → '),
          status: 'ok',
        },
      ]
      savedTokens += Math.max(0, beforeT - estimateTokens(traces[0].detail))
      changed = true
    }
    return changed ? { ...m, content, traces } : m
  })

  return { messages: next, savedTokens }
}

/**
 * Build a concise handover summary prompt when continuing work in a clean new thread.
 */
export function buildHandoverPrompt(thread: AgentThread): string {
  const recentAssistant = [...thread.messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.content.trim())
  const recentUser = [...thread.messages]
    .reverse()
    .find((m) => m.role === 'user' && m.content.trim())

  const parts = [
    `请接续上一个对话「${thread.title || '历史任务'}」的开发上下文（项目：${thread.repoName} / ${thread.branch}）：`,
    recentUser ? `- 上一轮需求：${recentUser.content.slice(0, 400)}` : '',
    recentAssistant ? `- 最新进展摘要：\n${recentAssistant.content.slice(0, 900)}` : '',
    thread.files.length > 0
      ? `- 已涉及文件（${thread.applied ? '已写入工作区' : '待应用'}）：${thread.files.map((f) => f.file).join(', ')}`
      : '',
    '\n请基于以上交接摘要继续：',
  ].filter(Boolean)
  return parts.join('\n')
}

export function mergeTokenUsage(
  base: TokenUsage | undefined,
  delta: { inputTokens: number; outputTokens: number; estimated?: boolean },
): TokenUsage {
  return {
    inputTokens: (base?.inputTokens ?? 0) + Math.max(0, Math.round(delta.inputTokens)),
    outputTokens: (base?.outputTokens ?? 0) + Math.max(0, Math.round(delta.outputTokens)),
    calls: (base?.calls ?? 0) + 1,
    estimated: Boolean(base?.estimated || delta.estimated),
  }
}

export function getModelPricing(
  model: string,
  prov?: ModelProvider,
): { inPerM: number; outPerM: number; currency: '¥' | '$' } {
  if (prov && (typeof prov.priceInPerM === 'number' || typeof prov.priceOutPerM === 'number')) {
    return {
      inPerM: prov.priceInPerM ?? 0,
      outPerM: prov.priceOutPerM ?? 0,
      currency: prov.priceCurrency ?? '¥',
    }
  }
  const m = model.toLowerCase()
  if (/ollama|local/.test(m) || prov?.isLocal) return { inPerM: 0, outPerM: 0, currency: '¥' }
  if (/deepseek/.test(m)) return { inPerM: 2, outPerM: 8, currency: '¥' }
  if (/qwen/.test(m)) return { inPerM: 2, outPerM: 6, currency: '¥' }
  if (/flash|mini|haiku/.test(m)) return { inPerM: 0.3, outPerM: 1.2, currency: '$' }
  if (/opus/.test(m)) return { inPerM: 15, outPerM: 75, currency: '$' }
  if (/sonnet|claude/.test(m)) return { inPerM: 3, outPerM: 15, currency: '$' }
  if (/gpt-5|codex|o1|o3/.test(m)) return { inPerM: 2.5, outPerM: 10, currency: '$' }
  return { inPerM: 1.5, outPerM: 6, currency: '$' }
}

export function computeUsageCost(
  usage: { inputTokens: number; outputTokens: number },
  model: string,
  prov?: ModelProvider,
): { cost: number; currency: '¥' | '$' } {
  const { inPerM, outPerM, currency } = getModelPricing(model, prov)
  const cost = (usage.inputTokens / 1_000_000) * inPerM + (usage.outputTokens / 1_000_000) * outPerM
  return { cost, currency }
}

export function formatCost(cost: number, currency: '¥' | '$'): string {
  if (cost <= 0) return `${currency}0`
  if (cost < 0.001) return `<${currency}0.001`
  return `${currency}${cost.toFixed(cost < 0.1 ? 3 : 2)}`
}

