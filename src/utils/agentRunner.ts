import type {
  Agent,
  AuditKind,
  AuditLog,
  DiffFile,
  FileEditPayload,
  ModelProvider,
  ModelStrength,
  RepoItem,
  Skill,
  Task,
  TaskVariant,
  WorkbenchSettings,
} from '../types/agent'
import { providerKind, readRepoFiles, runRepoCommand, scanProjectFiles, searchProjectText } from './desktopApi'
import { callProviderChatWithRetry } from './providerErrors'
import { computeLineDiff } from './diff'

export interface LaunchOptions {
  agent: Agent
  repo: RepoItem
  settings: WorkbenchSettings
  autoLocate: boolean
  targetFiles: string[]
  command: string
  instruction: string
  debate: boolean
  abCompare: boolean
  abProviderId: string
  abModel: string
  batchAudit: boolean
  skill?: Skill
  signal?: AbortSignal
  onProgress: (msg: string) => void
}

interface RawEdit {
  file?: string
  isNew?: boolean
  search?: string
  replace?: string
  content?: string
}

interface ParsedProposal {
  title: string
  summary: string
  risk: string
  checklist: string[]
  edits: RawEdit[]
}

const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false })
let seq = 0
const uid = () => `ar${Date.now()}-${seq++}`
const mkLog = (kind: AuditKind, title: string, desc: string, actor: string): AuditLog => ({ id: uid(), time: now(), kind, title, desc, actor })

function extractJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim()
  try {
    return JSON.parse(cleaned) as Record<string, unknown>
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>
      } catch {
        return null
      }
    }
    return null
  }
}

function buildDiffsFromEdits(
  rawEdits: RawEdit[],
  fileItems: { file: string; content: string }[],
  allowCreate: boolean,
): { ok: true; diffFiles: DiffFile[]; fileEdits: FileEditPayload[] } | { ok: false; error: string } {
  if (rawEdits.length === 0) return { ok: false, error: '模型未生成任何代码修改' }

  const byFile = new Map<string, { original: string; current: string; isNew: boolean }>()
  for (const ed of rawEdits) {
    const rel = String(ed.file ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim()
    if (!rel) return { ok: false, error: '模型返回了空文件路径' }

    const srcItem = fileItems.find((x) => x.file === rel) ?? fileItems.find((x) => x.file.endsWith(rel))
    if (!srcItem) {
      if (allowCreate || ed.isNew) {
        const content = String(ed.content ?? ed.replace ?? '')
        if (!content) return { ok: false, error: `新增文件 ${rel} 内容为空` }
        byFile.set(rel, { original: '', current: content, isNew: true })
        continue
      }
      return { ok: false, error: `模型返回了未读取的文件路径：${rel}` }
    }

    const entry = byFile.get(srcItem.file) ?? { original: srcItem.content, current: srcItem.content, isNew: false }
    const search = String(ed.search ?? '')
    const replace = String(ed.replace ?? '')
    if (!search || !entry.current.includes(search)) {
      return { ok: false, error: `补丁匹配失败：${srcItem.file} 的 search 片段未精确命中原文` }
    }
    entry.current = entry.current.replace(search, replace)
    byFile.set(srcItem.file, entry)
  }

  const diffFiles: DiffFile[] = []
  const fileEdits: FileEditPayload[] = []
  for (const [file, { original, current, isNew }] of byFile.entries()) {
    const { startLine, lines } = computeLineDiff(original, current)
    diffFiles.push({ file, badge: isNew ? 'New File' : 'Modified', startLine, lines })
    fileEdits.push({ file, originalContent: original, patchedContent: current, isNew })
  }
  return { ok: true, diffFiles, fileEdits }
}

function parseSingleProposal(obj: Record<string, unknown>, fallbackTitle: string): ParsedProposal {
  return {
    title: String(obj.title ?? fallbackTitle),
    summary: String(obj.summary ?? '已完成源码分析与补丁生成。'),
    risk: String(obj.risk ?? 'L2 受控写入 · 工作区补丁'),
    checklist:
      Array.isArray(obj.checklist) && obj.checklist.length > 0
        ? obj.checklist.map((x) => String(x))
        : ['已核对 Diff 改动范围', '确认写入本地磁盘前保留备份'],
    edits: Array.isArray(obj.edits) ? (obj.edits as RawEdit[]) : [],
  }
}

async function runSingleModelProposal(params: {
  prov: ModelProvider
  model: string
  strength: ModelStrength
  systemPrompt: string
  userPrompt: string
  signal?: AbortSignal
}) {
  const kind = providerKind(params.prov.id, params.prov.baseUrl, params.prov.kind)
  return callProviderChatWithRetry({
    kind,
    baseUrl: params.prov.baseUrl,
    apiKey: params.prov.apiKey,
    model: params.model,
    strength: params.strength,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    signal: params.signal,
  })
}

function extractSearchTerms(text: string): string[] {
  const stop = new Set(['这个', '那个', '怎么', '如果', '需要', '可以', '支持', '一个', '一些', '修改', '修复', '新增', '文件', '功能', '代码', '不要', '其他', '现在'])
  const tokens = new Set<string>()
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_.-]{2,}/g)) {
    tokens.add(m[0])
  }
  for (const m of text.matchAll(/[\u4e00-\u9fa5]{2,5}/g)) {
    if (!stop.has(m[0])) tokens.add(m[0])
  }
  return Array.from(tokens).slice(0, 10)
}

function extractPathsFromText(text: string, knownFiles: string[]): string[] {
  const norm = text.replace(/\\/g, '/')
  return knownFiles.filter((f) => norm.includes(f)).slice(0, 5)
}

export async function executeAgentRun(opts: LaunchOptions): Promise<{ ok: true; tasks: Task[] } | { ok: false; aborted?: boolean; error: string }> {
  const { agent, repo, settings, autoLocate, targetFiles, command, instruction, debate, abCompare, abProviderId, abModel, batchAudit, skill, signal, onProgress } = opts
  const primaryRoute = agent.id === 'pr' ? settings.routes.review : settings.routes.coding
  const primaryProv = settings.providers.find((p) => p.id === primaryRoute.providerId && p.enabled)

  if (!primaryProv || !primaryRoute.model || (!primaryProv.isLocal && !primaryProv.apiKey.trim())) {
    return { ok: false, error: '请先在「设置中心 → 模型与引擎」配置有效的模型供应商、API Key 并选择模型' }
  }

  const auditTrail: AuditLog[] = []
  const maxFilesLimit = skill ? Math.min(Math.max(1, skill.maxFiles), 8) : 6
  const skillSystemLines = skill
    ? [
        `[已套用复用技能：${skill.name}]`,
        skill.constraints.trim() ? `编码红线与约束：${skill.constraints.trim()}` : '',
        `单次修改最多涉及 ${skill.maxFiles} 个文件。`,
        skill.keepAssertions ? '严禁为了通过校验而删除、注释或放宽原有测试断言或类型检查。' : '',
      ].filter(Boolean)
    : []

  if (skill) {
    auditTrail.push(
      mkLog(
        'auto',
        '已注入复用技能约束',
        `套用「${skill.name}」（最多 ${skill.maxFiles} 文件${skill.keepAssertions ? ' · 严禁放宽断言' : ''}）`,
        '技能引擎',
      ),
    )
  }
  let cmdSection = ''
  let cmdBadge = agent.id === 'feature' ? '新需求开发' : agent.id === 'pr' ? 'Code Review' : '待校验'

  if (command.trim()) {
    onProgress(`1/4 正在本地运行检查命令：${command.trim()}…`)
    const cmdRes = await runRepoCommand(repo.path, command.trim())
    cmdBadge = cmdRes.ok ? `命令通过 (${cmdRes.durationMs}ms)` : `退出码 ${cmdRes.exitCode}`
    auditTrail.push(mkLog('auto', cmdRes.ok ? '本地校验命令通过' : '捕获本地校验异常', `${command.trim()} · 耗时 ${cmdRes.durationMs}ms`, agent.name))
    cmdSection = `\n[命令执行结果] \`${command.trim()}\` (exitCode=${cmdRes.exitCode}):\n${(cmdRes.stderr + '\n' + cmdRes.stdout).trim().slice(0, 4000)}\n`
  }

  onProgress('1/4 正在扫描项目结构…')
  const scanRes = await scanProjectFiles(repo.path)
  let filesToRead = targetFiles

  if (batchAudit && filesToRead.length === 0) {
    filesToRead = scanRes.files.filter((f) => /\.(ts|tsx|js|jsx|rs|py|go)$/i.test(f) && !f.endsWith('.d.ts')).slice(0, 6)
  } else if (autoLocate) {
    const fastRoute = settings.routes.fast
    const fastProvCand = settings.providers.find((p) => p.id === fastRoute.providerId && p.enabled)
    const useFast = fastProvCand && fastRoute.model && (fastProvCand.isLocal || fastProvCand.apiKey.trim())
    const locProv = useFast ? fastProvCand! : primaryProv
    const locModel = useFast ? fastRoute.model : primaryRoute.model
    const locStrength = useFast ? fastRoute.strength : 'low'

    onProgress(`1/4 正在使用 ${locModel} 自动定位相关源码文件…`)
    const terms = extractSearchTerms(`${instruction}\n${cmdSection}`)
    const hits = terms.length > 0 ? await searchProjectText(repo.path, terms) : []
    const mentionedInErr = extractPathsFromText(cmdSection + '\n' + scanRes.gitDiff, scanRes.files)

    const locSystem = [
      '你是代码定位专家。根据项目文件目录、关键字命中行、命令报错和任务描述，挑出最需要读取和修改的 1~5 个现有文件。',
      '严格只输出单个 JSON 对象：{"files":["相对路径1","相对路径2"],"reason":"一句话说明定位原因"}',
      '注意：files 中的路径必须来自提供的项目文件列表；如果是纯独立新建文件无需参考现有代码，files 可为空数组。',
    ].join('\n')
    const locUser = [
      `任务类型：${agent.name}`,
      `任务描述：${instruction}`,
      cmdSection,
      scanRes.gitDiff ? `[git diff 摘要]\n${scanRes.gitDiff.slice(0, 2000)}` : '',
      hits.length > 0 ? `[关键词命中行]\n${hits.map((h) => `${h.file}:${h.line}: ${h.text}`).join('\n')}` : '',
      `[项目文件列表]\n${scanRes.files.join('\n')}`,
    ]
      .filter(Boolean)
      .join('\n\n')

    const locRes = await runSingleModelProposal({ prov: locProv, model: locModel, strength: locStrength, systemPrompt: locSystem, userPrompt: locUser, signal })
    if (signal?.aborted) return { ok: false, aborted: true, error: '任务已取消' }
    const locJson = locRes.ok ? extractJson(locRes.content) : null
    const aiPicked = locJson && Array.isArray(locJson.files) ? locJson.files.map((x) => String(x).replace(/\\/g, '/').trim()) : []
    const validPicked = [...mentionedInErr, ...aiPicked].filter((f) => scanRes.files.includes(f))
    filesToRead = Array.from(new Set(validPicked)).slice(0, maxFilesLimit)

    if (filesToRead.length === 0 && agent.id !== 'feature') {
      const hitFiles = Array.from(new Set(hits.map((h) => h.file))).slice(0, 4)
      filesToRead = hitFiles.length > 0 ? hitFiles : scanRes.files.filter((f) => /\.(ts|tsx|js|jsx|rs|py|go)$/i.test(f)).slice(0, 4)
    }

    const reason = String(locJson?.reason ?? (mentionedInErr.length > 0 ? '从报错栈与目录自动定位' : '从项目目录与关键词检索定位'))
    auditTrail.push(
      mkLog(
        'auto',
        'AI 自动定位相关文件',
        filesToRead.length > 0 ? `${locModel} 定位到 ${filesToRead.join(', ')}（${reason}）` : `${locModel} 判定为新建独立模块（${reason}）`,
        locProv.name,
      ),
    )
  }

  const fileItems = filesToRead.length > 0 ? await readRepoFiles(repo.path, filesToRead) : []
  const oversized = fileItems.find((f) => f.truncated)
  if (oversized) {
    return { ok: false, error: `文件 ${oversized.file} 超过安全长度限制（160,000 字符），已拒绝读取` }
  }
  if (fileItems.length === 0 && agent.id !== 'feature') {
    return { ok: false, error: '请至少选择一个目标源码文件' }
  }

  auditTrail.push(
    mkLog('auto', '读取项目上下文', fileItems.length > 0 ? `读取 ${fileItems.map((f) => f.file).join(', ')}` : `扫描项目文件清单 (${scanRes.files.length} 个)`, agent.name),
  )

  const filesText = fileItems.map((f) => `--- FILE: ${f.file} ---\n${f.content}\n--- END FILE ---`).join('\n\n')
  const allowCreate = agent.id === 'feature'

  // 全库体检收件箱模式：拆出多张独立小卡片
  if (batchAudit) {
    onProgress(`2/4 正在使用 ${primaryProv.name} / ${primaryRoute.model} 进行全库体检并拆解任务队列…`)
    const batchSystem = [
      '你是一个代码质量与架构体检专家。请从提供的项目源码中找出 2 到 4 个相互独立的真实改进点或 Bug，拆分成独立任务卡片返回。',
      ...skillSystemLines,
      '严格只输出单个 JSON 对象：',
      '{"items":[{"title":"短标题","summary":"问题与修改方案","risk":"低风险/中风险","checklist":["确认项"],"edits":[{"file":"相对路径","search":"精确原文片段","replace":"修改后片段"}]}]}',
      '要求：每张卡片的 edits.search 必须与源码逐字一致；不同卡片尽量修改不同位置避免冲突。',
    ].join('\n')
    const batchUser = `项目：${repo.name} (${repo.branch})\n体检目标：${instruction}\n[项目源码]\n${filesText}`
    if (signal?.aborted) return { ok: false, aborted: true, error: '任务已取消' }
    const chatRes = await runSingleModelProposal({ prov: primaryProv, model: primaryRoute.model, strength: primaryRoute.strength, systemPrompt: batchSystem, userPrompt: batchUser, signal })
    if (signal?.aborted) return { ok: false, aborted: true, error: '任务已取消' }
    if (!chatRes.ok) return { ok: false, error: `全库体检请求失败：${chatRes.message}` }

    const parsed = extractJson(chatRes.content)
    const rawItems = parsed && Array.isArray(parsed.items) ? (parsed.items as Record<string, unknown>[]) : []
    if (rawItems.length === 0) return { ok: false, error: '全库体检未拆解出有效改动卡片，请缩小范围或调整提示词重试' }

    const createdTasks: Task[] = []
    for (const raw of rawItems.slice(0, 5)) {
      const prop = parseSingleProposal(raw, '全库体检发现问题')
      const built = buildDiffsFromEdits(prop.edits, fileItems, false)
      if (!built.ok) continue
      const tid = `t-${Date.now()}-${createdTasks.length}`
      const tAudit = [...auditTrail, mkLog('sandbox', '全库体检拆解任务', `${primaryRoute.model} 生成卡片 · ${chatRes.message}`, primaryProv.name)]
      createdTasks.push({
        id: tid,
        no: `#${Math.floor(100 + Math.random() * 899)}`,
        repo: repo.name,
        repoPath: repo.path,
        branch: repo.branch,
        crumb: prop.title.slice(0, 18),
        tag: '全库体检',
        title: prop.title,
        agentId: agent.id,
        trigger: `全库体检 · ${built.diffFiles.map((d) => d.file).join(', ')}`,
        executor: `${agent.name} (${primaryRoute.model})`,
        skillName: skill?.name ?? `${prop.title.slice(0, 14)} SOP`,
        instruction,
        appliedSkillId: skill?.id,
        steps: [
          { key: 's0', label: '全库扫描', agent: agent.name, agentNo: 'Step-01', detail: `扫描 ${fileItems.length} 个核心文件`, duration: '0.3s' },
          { key: 's1', label: '拆解补丁', agent: primaryRoute.model, agentNo: 'Step-02', detail: prop.summary, duration: `${(chatRes.latencyMs / 1000).toFixed(1)}s` },
          { key: 's2', label: 'Diff 审查', agent: '本地比对', agentNo: 'Step-03', detail: `涉及 ${built.diffFiles.length} 个文件`, duration: '0.1s' },
          { key: 's3', label: '应用补丁', agent: '人工确认', agentNo: '', detail: '确认后写入工作区并自动备份' },
          { key: 's4', label: '校验生效', agent: 'Worktree/本地', agentNo: '', detail: settings.defaultTestCmd },
        ],
        files: built.diffFiles,
        fileEdits: built.fileEdits,
        approval: {
          risk: prop.risk,
          metricLabel: '全库体检批次',
          before: '待处理',
          after: '已生成补丁',
          testBadge: cmdBadge,
          tscBadge: `${built.diffFiles.length} 个文件`,
          conclusion: prop.summary,
          checklist: prop.checklist.map((text, idx) => ({ id: `c${idx + 1}`, text, checked: idx === 0 })),
        },
        audit: tAudit,
      })
    }
    if (createdTasks.length === 0) return { ok: false, error: '全库体检返回的补丁片段未能精确匹配原文，请减少文件数后重试' }
    return { ok: true, tasks: createdTasks }
  }

  // 标准 / 新需求开发 / 双模型对抗 / A-B 对比
  const systemPrompt = [
    allowCreate
      ? '你是一个本地全栈编码 Agent，负责根据需求开发新功能（支持修改已有文件，也支持新增文件）。'
      : '你是一个严谨的本地编码 Agent，负责分析代码并输出精确、最小化且可直接落盘的修改补丁。',
    ...skillSystemLines,
    '严格只返回单个 JSON 对象，不要输出任何 JSON 以外的解释文字：',
    allowCreate
      ? '{"title":"简短中文标题","summary":"一句话说明实现方案","risk":"低风险/中风险","checklist":["检查项1","检查项2"],"edits":[{"file":"相对路径","isNew":false,"search":"修改已有文件时的精确原文片段","replace":"替换后代码","content":"当 isNew 为 true 时填写完整新文件内容"}]}'
      : '{"title":"简短中文标题","summary":"一句话说明问题与修复方案","risk":"低风险/中风险","checklist":["检查项1","检查项2"],"edits":[{"file":"相对路径","search":"原文件中精确匹配的连续代码片段","replace":"替换后的新代码片段"}]}',
    '修改已有文件时，edits.search 必须与提供的源码逐字完全匹配（含缩进）。',
  ].join('\n')

  const userPrompt = [
    `项目：${repo.name} (${repo.branch})`,
    `项目文件结构（前40个）：${scanRes.files.slice(0, 40).join(', ')}`,
    `任务指令：${instruction}`,
    cmdSection,
    scanRes.gitDiff ? `[当前 git diff]\n${scanRes.gitDiff}\n` : '',
    filesText ? `[参考源码]\n${filesText}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  // A/B 双模型竞技场
  if (abCompare) {
    const provB = settings.providers.find((p) => p.id === abProviderId && p.enabled)
    if (!provB || !abModel || (!provB.isLocal && !provB.apiKey.trim())) {
      return { ok: false, error: '请为 A/B 对比选择有效的第二个供应商与模型' }
    }
    onProgress(`2/4 A/B 竞技场：并行请求 ${primaryRoute.model} 与 ${abModel}…`)
    if (signal?.aborted) return { ok: false, aborted: true, error: '任务已取消' }
    const [resA, resB] = await Promise.all([
      runSingleModelProposal({ prov: primaryProv, model: primaryRoute.model, strength: primaryRoute.strength, systemPrompt, userPrompt, signal }),
      runSingleModelProposal({ prov: provB, model: abModel, strength: primaryRoute.strength, systemPrompt, userPrompt, signal }),
    ])
    if (signal?.aborted) return { ok: false, aborted: true, error: '任务已取消' }

    const variants: TaskVariant[] = []
    let primaryProp: ParsedProposal | null = null
    for (const [idx, res, label, modelName] of [
      ['A', resA, `方案 A · ${primaryRoute.model}`, primaryRoute.model] as const,
      ['B', resB, `方案 B · ${abModel}`, abModel] as const,
    ]) {
      if (!res.ok) continue
      const j = extractJson(res.content)
      if (!j) continue
      const prop = parseSingleProposal(j, `${agent.name} 方案 ${idx}`)
      const built = buildDiffsFromEdits(prop.edits, fileItems, allowCreate)
      if (!built.ok) continue
      if (!primaryProp) primaryProp = prop
      variants.push({ id: `v${idx}`, label, model: modelName, summary: prop.summary, files: built.diffFiles, fileEdits: built.fileEdits })
    }

    if (variants.length === 0 || !primaryProp) {
      return { ok: false, error: `A/B 两个模型均未生成有效可匹配补丁（A: ${resA.ok ? '格式/匹配失败' : resA.message}；B: ${resB.ok ? '格式/匹配失败' : resB.message}）` }
    }
    auditTrail.push(mkLog('sandbox', 'A/B 模型竞技场完成', `共生成 ${variants.length} 套可对比方案：${variants.map((v) => v.model).join(' vs ')}`, '竞技场引擎'))
    const tid = `t-${Date.now()}`
    return {
      ok: true,
      tasks: [{
        id: tid,
        no: `#${Math.floor(100 + Math.random() * 899)}`,
        repo: repo.name,
        repoPath: repo.path,
        branch: repo.branch,
        crumb: primaryProp.title.slice(0, 18),
        tag: 'A/B 对比',
        title: primaryProp.title,
        agentId: agent.id,
        trigger: `A/B 模型对比 · ${primaryRoute.model} vs ${abModel}`,
        executor: `${variants.map((v) => v.model).join(' / ')}`,
        skillName: skill?.name ?? `${primaryProp.title.slice(0, 12)} SOP`,
        instruction,
        appliedSkillId: skill?.id,
        steps: [
          { key: 's0', label: '读取上下文', agent: agent.name, agentNo: 'Step-01', detail: `读取 ${fileItems.length} 个源码文件`, duration: '0.2s' },
          { key: 's1', label: 'A/B 并行生成', agent: '双模型', agentNo: 'Step-02', detail: `并行产出 ${variants.length} 套方案`, duration: `${Math.max(resA.latencyMs, resB.latencyMs)}ms` },
          { key: 's2', label: 'Diff 对比', agent: '本地比对', agentNo: 'Step-03', detail: '可在 Diff 卡片顶部切换方案 A / B', duration: '0.1s' },
          { key: 's3', label: '应用补丁', agent: '人工确认', agentNo: '', detail: '应用当前选中的方案到工作区' },
          { key: 's4', label: '校验生效', agent: 'Worktree/本地', agentNo: '', detail: settings.defaultTestCmd },
        ],
        files: variants[0].files,
        fileEdits: variants[0].fileEdits,
        variants,
        activeVariantIdx: 0,
        approval: {
          risk: primaryProp.risk,
          metricLabel: '生成方案数',
          before: '单模型',
          after: `${variants.length} 套对比`,
          testBadge: cmdBadge,
          tscBadge: `${variants[0].files.length} 个文件`,
          conclusion: variants[0].summary,
          checklist: primaryProp.checklist.map((text, idx) => ({ id: `c${idx + 1}`, text, checked: idx === 0 })),
        },
        audit: [...auditTrail, mkLog('human', '待人工择优应用', '请在 Diff 卡片中对比并选择方案后拍板', '策略引擎')],
      }],
    }
  }

  // 单模型 + 可选「双模型左右互搏对抗审查」
  if (signal?.aborted) return { ok: false, aborted: true, error: '任务已取消' }
  onProgress(`2/4 正在调用编码模型 ${primaryProv.name} / ${primaryRoute.model}…`)
  const coderRes = await runSingleModelProposal({ prov: primaryProv, model: primaryRoute.model, strength: primaryRoute.strength, systemPrompt, userPrompt, signal })
  if (signal?.aborted) return { ok: false, aborted: true, error: '任务已取消' }
  if (!coderRes.ok) return { ok: false, error: `模型调用失败：${coderRes.message}` }

  const coderJson = extractJson(coderRes.content)
  if (!coderJson) return { ok: false, error: `模型未返回有效 JSON：${coderRes.content.slice(0, 240)}` }

  let prop = parseSingleProposal(coderJson, `${agent.name} 生成方案`)
  let built = buildDiffsFromEdits(prop.edits, fileItems, allowCreate)
  if (!built.ok) return { ok: false, error: built.error }

  auditTrail.push(mkLog('sandbox', '编码模型生成初稿', `${primaryProv.name} / ${primaryRoute.model} · ${coderRes.message}`, primaryProv.name))

  if (debate) {
    const revRoute = settings.routes.review
    const revProv = settings.providers.find((p) => p.id === revRoute.providerId && p.enabled)
    if (revProv && revRoute.model && (revProv.isLocal || revProv.apiKey.trim())) {
      onProgress(`3/4 双模型互搏：审查模型 ${revProv.name} / ${revRoute.model} 正在挑刺…`)
      const diffText = built.diffFiles
        .map((df) => `${df.file}:\n${df.lines.map((l) => `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '} ${l.text}`).join('\n')}`)
        .join('\n\n')
      const reviewRes = await runSingleModelProposal({
        prov: revProv,
        model: revRoute.model,
        strength: revRoute.strength,
        systemPrompt: '你是严格的代码审查官，负责审查另一位模型产出的补丁是否有逻辑 bug、类型错误或边界遗漏。只输出 JSON：{"approved":true/false,"critique":"简短中文审查意见"}',
        userPrompt: `任务：${instruction}\n提案摘要：${prop.summary}\n拟修改 Diff：\n${diffText.slice(0, 6000)}`,
        signal,
      })
      if (signal?.aborted) return { ok: false, aborted: true, error: '任务已取消' }
      if (reviewRes.ok) {
        const revJson = extractJson(reviewRes.content)
        const approved = revJson ? Boolean(revJson.approved) : true
        const critique = String(revJson?.critique ?? '审查完成')
        auditTrail.push(mkLog(approved ? 'verify' : 'human', approved ? '审查模型复核通过' : '审查模型打回重写', `${revRoute.model}：${critique}`, revProv.name))

        if (!approved) {
          onProgress(`3/4 审查未通过，编码模型正在按意见自动修正…`)
          const fixRes = await runSingleModelProposal({
            prov: primaryProv,
            model: primaryRoute.model,
            strength: primaryRoute.strength,
            systemPrompt,
            userPrompt: `${userPrompt}\n\n[上一版补丁被独立审查官打回]\n审查意见：${critique}\n请修正上述问题并重新输出完整 JSON 补丁。`,
            signal,
          })
          if (signal?.aborted) return { ok: false, aborted: true, error: '任务已取消' }
          if (fixRes.ok) {
            const fixJson = extractJson(fixRes.content)
            if (fixJson) {
              const fixProp = parseSingleProposal(fixJson, prop.title)
              const fixBuilt = buildDiffsFromEdits(fixProp.edits, fileItems, allowCreate)
              if (fixBuilt.ok) {
                prop = fixProp
                built = fixBuilt
                auditTrail.push(mkLog('sandbox', '编码模型已完成修正', `${primaryRoute.model} 按审查意见重修补丁`, primaryProv.name))
              }
            }
          }
        }
      }
    }
  }

  auditTrail.push(mkLog('human', '待人工确认应用', `已生成 ${built.diffFiles.length} 个文件的 Diff，等待写入工作区`, '策略引擎'))

  const tid = `t-${Date.now()}`
  return {
    ok: true,
    tasks: [{
      id: tid,
      no: `#${Math.floor(100 + Math.random() * 899)}`,
      repo: repo.name,
      repoPath: repo.path,
      branch: repo.branch,
      crumb: prop.title.slice(0, 18),
      tag: debate ? '双模型互搏' : agent.name,
      title: prop.title,
      agentId: agent.id,
      trigger: command.trim() ? `本地命令 · ${command.trim()}` : `${agent.name} · ${instruction.slice(0, 26)}`,
      executor: `${agent.name} (${primaryRoute.model})`,
      skillName: skill?.name ?? `${prop.title.slice(0, 14)} SOP`,
      instruction,
      appliedSkillId: skill?.id,
      steps: [
        { key: 's0', label: '读取上下文', agent: agent.name, agentNo: 'Step-01', detail: fileItems.length > 0 ? `读取 ${fileItems.map((f) => f.file).join(', ')}` : '基于项目结构规划', duration: '0.2s' },
        { key: 's1', label: '生成补丁', agent: primaryRoute.model, agentNo: 'Step-02', detail: prop.summary, duration: `${(coderRes.latencyMs / 1000).toFixed(1)}s` },
        { key: 's2', label: debate ? '对抗审查' : 'Diff 比对', agent: debate ? settings.routes.review.model || 'Reviewer' : '本地比对', agentNo: 'Step-03', detail: `共 ${built.diffFiles.length} 个文件待处理`, duration: '0.1s' },
        { key: 's3', label: '应用补丁', agent: '人工确认', agentNo: '', detail: '写入工作区并自动保存原文件备份' },
        { key: 's4', label: '校验生效', agent: 'Worktree/本地', agentNo: '', detail: settings.defaultTestCmd },
      ],
      files: built.diffFiles,
      fileEdits: built.fileEdits,
      approval: {
        risk: prop.risk,
        metricLabel: '涉及文件数',
        before: '待处理',
        after: `${built.diffFiles.length} 个文件`,
        testBadge: cmdBadge,
        tscBadge: `${built.diffFiles.length} 个文件待写入`,
        conclusion: prop.summary,
        checklist: prop.checklist.map((text, idx) => ({ id: `c${idx + 1}`, text, checked: idx === 0 })),
      },
      audit: auditTrail,
    }],
  }
}

export async function refineTaskPatch(params: {
  task: Task
  feedback: string
  settings: WorkbenchSettings
  skill?: Skill
}): Promise<{ ok: true; files: DiffFile[]; fileEdits: FileEditPayload[]; summary: string; model: string } | { ok: false; error: string }> {
  const { task, feedback, settings, skill } = params
  const route = task.agentId === 'pr' ? settings.routes.review : settings.routes.coding
  const prov = settings.providers.find((p) => p.id === route.providerId && p.enabled)
  if (!prov || !route.model || (!prov.isLocal && !prov.apiKey.trim())) {
    return { ok: false, error: '请先在「设置中心 → 模型与引擎」配置有效的编码模型与 Key' }
  }
  if (task.fileEdits.length === 0) {
    return { ok: false, error: '当前任务没有可微调的源码补丁' }
  }

  const skillLines = skill
    ? [
        `[复用技能红线：${skill.name}]`,
        skill.constraints.trim() ? `约束：${skill.constraints.trim()}` : '',
        skill.keepAssertions ? '严禁放宽或删除原有测试断言或类型检查。' : '',
      ].filter(Boolean)
    : []

  const systemPrompt = [
    '你是严谨的本地编码 Agent，正在根据用户的审查反馈，在当前“拟修改后的代码”基础上做增量微调。',
    ...skillLines,
    '严格只输出单个 JSON 对象，不要输出任何额外说明：',
    '{"summary":"一句话说明本次微调修改","edits":[{"file":"相对路径","search":"当前拟修改后代码中的精确原文片段","replace":"微调后的新代码片段"}]}',
    '注意：edits.search 必须与提供的[当前拟修改后代码]逐字完全匹配（含缩进）。',
  ].join('\n')

  const patchedFilesText = task.fileEdits
    .map((e) => `--- FILE: ${e.file} ---\n${e.patchedContent}\n--- END FILE ---`)
    .join('\n\n')

  const userPrompt = [
    `原任务：${task.title}`,
    `原方案摘要：${task.approval.conclusion}`,
    `用户补充微调意见：${feedback}`,
    `[当前拟修改后代码]\n${patchedFilesText}`,
  ].join('\n\n')

  const res = await runSingleModelProposal({
    prov,
    model: route.model,
    strength: route.strength,
    systemPrompt,
    userPrompt,
  })
  if (!res.ok) return { ok: false, error: `微调请求失败：${res.message}` }

  const json = extractJson(res.content)
  if (!json) return { ok: false, error: `模型未返回有效 JSON：${res.content.slice(0, 200)}` }

  const rawEdits = Array.isArray(json.edits) ? (json.edits as RawEdit[]) : []
  if (rawEdits.length === 0) return { ok: false, error: '模型未输出任何增量修改' }

  const byFile = new Map<string, { original: string; current: string; isNew?: boolean }>()
  for (const e of task.fileEdits) {
    byFile.set(e.file, { original: e.originalContent, current: e.patchedContent, isNew: e.isNew })
  }

  for (const ed of rawEdits) {
    const rel = String(ed.file ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim()
    const matchKey = byFile.has(rel) ? rel : Array.from(byFile.keys()).find((k) => k.endsWith(rel))
    if (!matchKey) return { ok: false, error: `微调返回了未知文件：${rel}` }

    const entry = byFile.get(matchKey)!
    if (entry.isNew && ed.content && !ed.search) {
      entry.current = String(ed.content)
      continue
    }
    const search = String(ed.search ?? '')
    const replace = String(ed.replace ?? '')
    if (!search || !entry.current.includes(search)) {
      return { ok: false, error: `微调补丁匹配失败：${matchKey} 的 search 片段未精确命中当前拟修改代码` }
    }
    entry.current = entry.current.replace(search, replace)
  }

  const nextDiffFiles: DiffFile[] = []
  const nextFileEdits: FileEditPayload[] = []
  for (const [file, { original, current, isNew }] of byFile.entries()) {
    const { startLine, lines } = computeLineDiff(original, current)
    nextDiffFiles.push({ file, badge: isNew ? 'New File' : 'Modified', startLine, lines })
    nextFileEdits.push({ file, originalContent: original, patchedContent: current, isNew })
  }

  return {
    ok: true,
    files: nextDiffFiles,
    fileEdits: nextFileEdits,
    summary: String(json.summary ?? `已按反馈「${feedback.slice(0, 24)}」微调补丁`),
    model: route.model,
  }
}
