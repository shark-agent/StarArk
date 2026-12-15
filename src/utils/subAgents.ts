import type { FileEditPayload, ModelProvider, ModelStrength, ToolTraceItem, WorkbenchSettings } from '../types/agent'
import { providerKind, readRepoFiles, scanProjectFiles, searchProjectText } from './desktopApi'
import { computeLineDiff } from './diff'
import { callProviderChatWithRetry } from './providerErrors'

export type UsageReporter = (u: { inputTokens: number; outputTokens: number; estimated?: boolean }) => void

export const MAX_PARALLEL_SCOUTS = 3

interface RouteHandle {
  prov: ModelProvider
  model: string
  strength: ModelStrength
  kind: string
  label: string
}

/** Resolve a stage route (fast / review); gracefully fall back to the coding route. */
export function resolveStageRoute(settings: WorkbenchSettings, stage: 'fast' | 'review' | 'coding'): RouteHandle | null {
  const tryRoute = (name: 'fast' | 'review' | 'coding'): RouteHandle | null => {
    const r = settings.routes[name]
    const prov = settings.providers.find((p) => p.id === r.providerId && p.enabled)
    if (!prov || !r.model || (!prov.isLocal && !prov.apiKey.trim())) return null
    return {
      prov,
      model: r.model,
      strength: r.strength,
      kind: providerKind(prov.id, prov.baseUrl, prov.kind),
      label: `${prov.name}/${r.model}`,
    }
  }
  return tryRoute(stage) ?? tryRoute('coding')
}

function extractJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim()
  try {
    return JSON.parse(cleaned) as Record<string, unknown>
  } catch {
    const s = cleaned.indexOf('{')
    const e = cleaned.lastIndexOf('}')
    if (s >= 0 && e > s) {
      try {
        return JSON.parse(cleaned.slice(s, e + 1)) as Record<string, unknown>
      } catch {
        return null
      }
    }
    return null
  }
}

interface ScoutTask {
  role: string
  focus: string
  terms: string[]
  files: string[]
}

function fallbackTerms(text: string): string[] {
  const set = new Set<string>()
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_.-]{2,}/g)) set.add(m[0])
  return Array.from(set).slice(0, 6)
}

export interface ScoutPhaseParams {
  settings: WorkbenchSettings
  execPath: string
  userInput: string
  mentionedFiles: string[]
  isProtected: (file: string) => boolean
  signal?: AbortSignal
  pushTrace: (t: ToolTraceItem) => void
  patchTrace: (id: string, patch: Partial<ToolTraceItem>) => void
  newId: () => string
  onUsage?: UsageReporter
}

/**
 * Controlled read-only parallel exploration: a fast model splits the request into
 * non-overlapping scouting tasks; each scout only searches/reads (never writes) and
 * returns a short digest that is injected into the main coding agent's first prompt.
 */
export async function runScoutPhase(p: ScoutPhaseParams): Promise<{ report: string; scouts: number }> {
  const route = resolveStageRoute(p.settings, 'fast')
  if (!route) return { report: '', scouts: 0 }

  const plannerId = p.newId()
  const t0 = Date.now()
  p.pushTrace({ id: plannerId, tool: 'sub_agent', label: '子 Agent · 任务拆分', detail: `${route.label} 正在拆分勘察任务`, status: 'running' })

  const scan = await scanProjectFiles(p.execPath)
  const fileList = scan.ok ? scan.files.filter((f) => !p.isProtected(f)).slice(0, 160) : []
  const plannerRes = await callProviderChatWithRetry({
    kind: route.kind,
    baseUrl: route.prov.baseUrl,
    apiKey: route.prov.apiKey,
    model: route.model,
    strength: route.strength,
    systemPrompt: [
      '你是编码任务的勘察拆分器，只负责把需求拆成互不重叠的只读勘察子任务，不要写代码。',
      `最多 ${MAX_PARALLEL_SCOUTS} 个子任务；各子任务关注的模块/文件必须互不重叠；files 只能从给定文件列表中选择，每个最多 3 个。`,
      '严格只输出 JSON：{"tasks":[{"role":"角色名(如 检索员/依赖追踪员)","focus":"一句话说明要查清什么","terms":["关键词"],"files":["相对路径"]}]}',
    ].join('\n'),
    userPrompt: `开发需求：\n${p.userInput.slice(0, 1500)}\n${p.mentionedFiles.length ? `\n已 @ 引用文件：${p.mentionedFiles.join(', ')}` : ''}\n\n项目文件列表：\n${fileList.join('\n')}`,
    signal: p.signal,
    maxRetries: 2,
  })
  if (plannerRes.ok) p.onUsage?.(plannerRes.usage ?? { inputTokens: 0, outputTokens: 0 })

  let tasks: ScoutTask[] = []
  if (plannerRes.ok) {
    const j = extractJson(plannerRes.content)
    const raw = j && Array.isArray(j.tasks) ? (j.tasks as Record<string, unknown>[]) : []
    tasks = raw.slice(0, MAX_PARALLEL_SCOUTS).map((x, i) => ({
      role: String(x.role ?? `勘察员${i + 1}`).slice(0, 12),
      focus: String(x.focus ?? '').slice(0, 120),
      terms: Array.isArray(x.terms) ? x.terms.map((t) => String(t)).filter(Boolean).slice(0, 5) : [],
      files: Array.isArray(x.files) ? x.files.map((f) => String(f).replace(/\\/g, '/')).filter((f) => fileList.includes(f)).slice(0, 3) : [],
    }))
    tasks = tasks.filter((t) => t.terms.length > 0 || t.files.length > 0)
  }
  if (tasks.length === 0) {
    const terms = fallbackTerms(p.userInput)
    if (terms.length > 0) tasks = [{ role: '检索员', focus: '定位与需求相关的代码位置', terms, files: p.mentionedFiles.slice(0, 3) }]
  }
  if (tasks.length === 0) {
    p.patchTrace(plannerId, { status: 'error', detail: '未能拆分出勘察任务，已回退为单 Agent', durationMs: Date.now() - t0 })
    return { report: '', scouts: 0 }
  }
  p.patchTrace(plannerId, { status: 'ok', detail: `拆分为 ${tasks.length} 个并行只读勘察任务`, durationMs: Date.now() - t0 })

  const scoutIds = tasks.map(() => p.newId())
  tasks.forEach((t, i) => {
    p.pushTrace({ id: scoutIds[i], tool: 'sub_agent', label: `子 Agent · ${t.role}`, detail: t.focus || t.terms.join(', '), status: 'running' })
  })

  const results = await Promise.all(
    tasks.map(async (t, i) => {
      const ts = Date.now()
      try {
        const hits = t.terms.length > 0 ? await searchProjectText(p.execPath, t.terms) : []
        const safeHits = hits.filter((h) => !p.isProtected(h.file)).slice(0, 25)
        const readList = t.files.filter((f) => !p.isProtected(f))
        const items = readList.length > 0 ? await readRepoFiles(p.execPath, readList) : []
        const evidence = [
          safeHits.length ? `[搜索命中]\n${safeHits.map((h) => `${h.file}:${h.line}: ${h.text}`).join('\n')}` : '[搜索命中] 无',
          ...items.map((it) => `--- FILE: ${it.file} ---\n${it.content.slice(0, 6000)}\n--- END FILE ---`),
        ].join('\n\n')
        const res = await callProviderChatWithRetry({
          kind: route.kind,
          baseUrl: route.prov.baseUrl,
          apiKey: route.prov.apiKey,
          model: route.model,
          strength: route.strength,
          systemPrompt: '你是只读勘察子 Agent，不能也不需要修改任何文件。根据证据用不超过 300 字的中文要点汇报：相关文件/函数/行号、关键发现、潜在风险。不确定的地方明确说明“未确认”。',
          userPrompt: `总需求：${p.userInput.slice(0, 800)}\n你的角色：${t.role}\n你的任务：${t.focus}\n\n${evidence}`,
          signal: p.signal,
          maxRetries: 2,
        })
        if (!res.ok) {
          p.patchTrace(scoutIds[i], { status: 'error', detail: res.message.split('\n')[0].slice(0, 90), durationMs: Date.now() - ts })
          return ''
        }
        p.onUsage?.(res.usage ?? { inputTokens: 0, outputTokens: 0 })
        const digest = res.content.trim().slice(0, 1200)
        p.patchTrace(scoutIds[i], { status: 'ok', detail: `完成 · ${digest.length} 字 · 命中 ${safeHits.length} 处 / 读 ${items.length} 文件`, durationMs: Date.now() - ts })
        return `【${t.role} · ${t.focus}】\n${digest}`
      } catch (e) {
        p.patchTrace(scoutIds[i], { status: 'error', detail: e instanceof Error ? e.message.slice(0, 90) : '子 Agent 异常', durationMs: Date.now() - ts })
        return ''
      }
    }),
  )

  const ok = results.filter(Boolean)
  return { report: ok.join('\n\n'), scouts: ok.length }
}

export interface ReviewerParams {
  settings: WorkbenchSettings
  edits: FileEditPayload[]
  userInput: string
  signal?: AbortSignal
  pushTrace: (t: ToolTraceItem) => void
  patchTrace: (id: string, patch: Partial<ToolTraceItem>) => void
  newId: () => string
  onUsage?: UsageReporter
}

/** Read-only cross review of the final diff by the review-stage model. */
export async function runReviewer(p: ReviewerParams): Promise<string> {
  const route = resolveStageRoute(p.settings, 'review')
  if (!route || p.edits.length === 0) return ''
  const id = p.newId()
  const t0 = Date.now()
  p.pushTrace({ id, tool: 'sub_agent', label: '子 Agent · Review 员', detail: `${route.label} 正在交叉审查 ${p.edits.length} 个改动文件`, status: 'running' })

  let diffText = ''
  for (const e of p.edits) {
    const d = computeLineDiff(e.originalContent, e.patchedContent, 2)
    const body = d.lines.map((l) => `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '}${l.text}`).join('\n')
    diffText += `### ${e.file}${e.isNew ? ' (新增)' : ''}\n${body.slice(0, 3500)}\n\n`
    if (diffText.length > 9000) break
  }
  const res = await callProviderChatWithRetry({
    kind: route.kind,
    baseUrl: route.prov.baseUrl,
    apiKey: route.prov.apiKey,
    model: route.model,
    strength: route.strength,
    systemPrompt: '你是资深代码审查子 Agent（只读）。只审查给出的 diff，关注：空值/边界、类型安全、并发与竞态、遗漏的调用方、明显回归风险。最多 5 条，每条一行并给出文件名；若没有明显问题只输出“未发现明显问题”。不要重复 diff 内容，不要客套。',
    userPrompt: `开发需求：${p.userInput.slice(0, 600)}\n\n改动 diff：\n${diffText}`,
    signal: p.signal,
    maxRetries: 1,
  })
  if (!res.ok) {
    p.patchTrace(id, { status: 'error', detail: res.message.split('\n')[0].slice(0, 90), durationMs: Date.now() - t0 })
    return ''
  }
  p.onUsage?.(res.usage ?? { inputTokens: 0, outputTokens: 0 })
  const text = res.content.trim().slice(0, 1500)
  p.patchTrace(id, { status: 'ok', detail: `审查完成 · ${text.length} 字`, durationMs: Date.now() - t0 })
  return text
}
