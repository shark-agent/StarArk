import type {
  ActiveRunCheckpoint,
  ChatTurn,
  DiffFile,
  EvidenceRecord,
  FileEditPayload,
  ImageAttachment,
  PendingAlignment,
  PendingCommandApproval,
  ProviderErrorCode,
  RepoItem,
  Skill,
  TokenUsage,
  ToolTraceItem,
  WorkbenchSettings,
  WriteMode,
} from '../types/agent'
import {
  applyFilePatches,
  createOrBindRemoteRepo,
  emitBrowserAutoOpen,
  emitLiveBrowserState,
  execEmbeddedBrowserStep,
  fetchUrlContent,
  generateSshKey,
  inspectBrowserPage,
  inspectGitSshAndGh,
  inspectRepoGit,
  liveBrowserAction,
  prepareTaskWorktree,
  providerKind,
  readRepoFiles,
  runRepoCommand,
  runRepoCommandStream,
  sandboxWorktreeVerify,
  scanProjectFiles,
  searchProjectText,
  searchWebContent,
  type ControlledBrowserResult,
  type LiveStepHistoryItem,
} from './desktopApi'
import { computeLineDiff } from './diff'
import { classifyUserIntent, type IntentMode } from './intentClassifier'
import {
  autoCompactLoopMessages,
  estimatePromptTokens,
  estimateTokens,
  formatTokenCount,
  getModelContextLimit,
  mergeTokenUsage,
} from './contextManager'
import { callProviderChatWithRetry } from './providerErrors'
import { runReviewer, runScoutPhase } from './subAgents'

const MAX_LOOP_STEPS = 10

let tSeq = 0
const tid = () => `tr${Date.now()}-${tSeq++}`

function matchesProtected(file: string, rules: string[]): string | undefined {
  return rules.find((rule) => {
    const prefix = rule.replace(/\*.*$/, '')
    return prefix && file.includes(prefix)
  })
}

const SAFE_CMD_PREFIXES = [
  'npx tsc',
  'tsc',
  'npm test',
  'npm run test',
  'npm run lint',
  'npm run build',
  'npm run check',
  'npm run typecheck',
  'npx vite build',
  'vitest',
  'npx vitest',
  'jest',
  'npx jest',
  'pnpm test',
  'pnpm lint',
  'pnpm build',
  'pnpm typecheck',
  'yarn test',
  'yarn build',
  'cargo check',
  'cargo test',
  'cargo clippy',
  'pytest',
  'go test',
  'git status',
  'git diff',
  'git log',
  'dir',
  'ls',
  'rg',
  'findstr',
  'node -v',
  'python --version',
]

function isCatastrophicCommand(cmd: string): boolean {
  const lower = cmd.trim().toLowerCase()
  return (
    /\b(rm\s+-[a-z]*r|del\s+\/[sq]|rmdir\s+\/s|remove-item\s+.*-recurse|format\s+[a-z]:|shutdown|git\s+push\s+.*--force|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f)\b/.test(
      lower,
    ) || /:\(\)\{/.test(lower)
  )
}

function isSafeAutoCommand(cmd: string, userDefaultCmd: string, approvedCommands: string[] = []): boolean {
  const c = cmd.trim()
  if (!c || isCatastrophicCommand(c)) return false
  if (approvedCommands.includes(c)) return true
  if (userDefaultCmd.trim() && c === userDefaultCmd.trim()) return true
  if (/[;&|`$<>]/.test(c)) return false
  const lower = c.toLowerCase()
  if (/\b(rm|del|rmdir|remove-item|format|shutdown|sudo|push|reset|clean|install|add)\b/.test(lower)) return false
  return SAFE_CMD_PREFIXES.some((p) => lower === p || lower.startsWith(`${p} `))
}

function parseActionJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim()
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      return JSON.parse(cleaned) as Record<string, unknown>
    } catch {
      // fall through
    }
  }
  const s = cleaned.indexOf('{')
  const e = cleaned.lastIndexOf('}')
  if (s >= 0 && e > s) {
    try {
      const parsed = JSON.parse(cleaned.slice(s, e + 1)) as Record<string, unknown>
      if (parsed && typeof parsed.action === 'string') return parsed
    } catch {
      return null
    }
  }
  return null
}

function applySearchReplace(content: string, search: string, replace: string): { ok: true; next: string } | { ok: false } {
  if (!search) return { ok: false }
  if (content.includes(search)) {
    return { ok: true, next: content.replace(search, replace) }
  }
  const normC = content.replace(/\r\n/g, '\n')
  const normS = search.replace(/\r\n/g, '\n')
  if (normC.includes(normS)) {
    const hasCrlf = content.includes('\r\n')
    const normR = replace.replace(/\r\n/g, '\n')
    const replaced = normC.replace(normS, normR)
    return { ok: true, next: hasCrlf ? replaced.replace(/\n/g, '\r\n') : replaced }
  }
  return { ok: false }
}

function rebuildWorkspaceDiffs(
  editMap: Map<string, FileEditPayload>,
): { files: DiffFile[]; fileEdits: FileEditPayload[] } {
  const files: DiffFile[] = []
  const fileEdits: FileEditPayload[] = []
  for (const e of editMap.values()) {
    if (!e.isNew && e.originalContent === e.patchedContent) continue
    const { startLine, lines } = computeLineDiff(e.originalContent, e.patchedContent)
    files.push({ file: e.file, badge: e.isNew ? 'New File' : 'Modified', startLine, lines })
    fileEdits.push(e)
  }
  return { files, fileEdits }
}

export interface AgentLoopParams {
  threadId: string
  repo: RepoItem
  settings: WorkbenchSettings
  writeMode: WriteMode
  alignMode?: boolean
  priorTurns: ChatTurn[]
  userInput: string
  mentionedFiles: string[]
  images?: ImageAttachment[]
  existingEdits: FileEditPayload[]
  approvedCommands?: string[]
  worktreeIsolated?: boolean
  existingWorktreePath?: string
  multiAgent?: boolean
  skill?: Skill
  skills?: Skill[]
  forceIntentMode?: IntentMode
  signal?: AbortSignal
  resumeState?: {
    convMessages: { role: 'user' | 'assistant'; content: string }[]
    traces: ToolTraceItem[]
    command: string
    approved: boolean
    pendingAction?: Record<string, unknown>
  }
  resumeAlign?: {
    convMessages: { role: 'user' | 'assistant'; content: string }[]
    traces: ToolTraceItem[]
    userReply: string
    startCoding: boolean
  }
  resumeCheckpoint?: ActiveRunCheckpoint
  onCheckpoint?: (cp: ActiveRunCheckpoint) => void
  onWorktreeReady?: (wtPath: string) => void
  onTraceUpdate: (traces: ToolTraceItem[]) => void
  onWorkspaceUpdate: (files: DiffFile[], fileEdits: FileEditPayload[], autoApplied: boolean) => void
  onCommandStream?: (info: { runId?: string; command: string; output: string; running: boolean } | null) => void
}

export interface AgentLoopResult {
  ok: boolean
  aborted?: boolean
  pendingCommand?: PendingCommandApproval
  pendingAlignment?: PendingAlignment
  summary: string
  intentMode?: IntentMode
  traces: ToolTraceItem[]
  files: DiffFile[]
  fileEdits: FileEditPayload[]
  autoApplied: boolean
  evidence?: EvidenceRecord[]
  unverifiedEdits?: boolean
  error?: string
  errorCode?: ProviderErrorCode
  usage?: TokenUsage
}

export async function runAutonomousAgentTurn(params: AgentLoopParams): Promise<AgentLoopResult> {
  const {
    threadId,
    repo,
    settings,
    writeMode,
    alignMode = false,
    priorTurns,
    userInput,
    mentionedFiles,
    images = [],
    existingEdits,
    approvedCommands = [],
    worktreeIsolated = true,
    existingWorktreePath = '',
    multiAgent = false,
    skill,
    signal,
    resumeState,
    resumeAlign,
    resumeCheckpoint,
    onCheckpoint,
    onWorktreeReady,
    onTraceUpdate,
    onWorkspaceUpdate,
  } = params

  const route = settings.routes.coding
  const prov = settings.providers.find((p) => p.id === route.providerId && p.enabled)
  if (!prov || !route.model || (!prov.isLocal && !prov.apiKey.trim())) {
    return {
      ok: false,
      summary: '',
      traces: [],
      files: [],
      fileEdits: existingEdits,
      autoApplied: false,
      error: '请先在「设置中心 → 模型与引擎」配置有效的模型供应商、API Key 并选择模型。',
    }
  }

  const traces: ToolTraceItem[] = resumeCheckpoint
    ? [...resumeCheckpoint.traces]
    : resumeState
      ? [...resumeState.traces]
      : resumeAlign
        ? [...resumeAlign.traces]
        : []
  const pushTrace = (t: ToolTraceItem) => {
    traces.push(t)
    onTraceUpdate([...traces])
  }
  const updateLastTrace = (patch: Partial<ToolTraceItem>) => {
    const last = traces[traces.length - 1]
    if (last) Object.assign(last, patch)
    onTraceUpdate([...traces])
  }

  const editMap = new Map<string, FileEditPayload>()
  for (const e of existingEdits) editMap.set(e.file, { ...e })
  const diskWrittenThisRun = new Set<string>()
  let autoAppliedThisTurn = false
  let editedThisTurn = resumeCheckpoint?.editedThisTurn ?? false
  let verifiedAfterLastEdit = resumeCheckpoint?.verifiedAfterLastEdit ?? false
  const evidenceList: EvidenceRecord[] = resumeCheckpoint ? [...resumeCheckpoint.evidence] : []
  let turnUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, calls: 0 }
  const recordUsage = (
    u: { inputTokens: number; outputTokens: number; estimated?: boolean } | undefined,
    fallbackIn?: number,
    fallbackOut?: number,
  ) => {
    if (u && (u.inputTokens > 0 || u.outputTokens > 0)) {
      turnUsage = mergeTokenUsage(turnUsage, u)
    } else if ((fallbackIn ?? 0) > 0 || (fallbackOut ?? 0) > 0) {
      turnUsage = mergeTokenUsage(turnUsage, { inputTokens: fallbackIn ?? 0, outputTokens: fallbackOut ?? 0, estimated: true })
    }
  }
  const requireEvidence = settings.requireEvidence ?? true
  const resumeCountBase = resumeCheckpoint?.resumeCount ?? 0

  let activeWorktreePath = existingWorktreePath
  if (worktreeIsolated && repo.hasGit && repo.hasCommits && !activeWorktreePath) {
    const tWt = Date.now()
    pushTrace({ id: tid(), tool: 'sandbox_verify', label: '准备任务独立 Worktree', detail: repo.name, status: 'running' })
    const wtRes = await prepareTaskWorktree(repo.path, threadId)
    if (wtRes.ok && wtRes.worktreePath) {
      activeWorktreePath = wtRes.worktreePath
      onWorktreeReady?.(wtRes.worktreePath)
      updateLastTrace({ status: 'ok', detail: '已启用 Git Worktree 并发隔离', durationMs: Date.now() - tWt })
    } else {
      updateLastTrace({ status: 'error', detail: wtRes.message || '未开启 Worktree，改用基线锁保护', durationMs: Date.now() - tWt })
    }
  }
  const isIsolatedWt = Boolean(activeWorktreePath)
  const execPath = activeWorktreePath || repo.path

  // Pre-read @mentioned files so the model sees them right away
  let preloadedBlock = ''
  if (!resumeCheckpoint && !resumeState && !resumeAlign && mentionedFiles.length > 0) {
    const t0 = Date.now()
    pushTrace({
      id: tid(),
      tool: 'read_files',
      label: `读取引用文件 (${mentionedFiles.length})`,
      detail: mentionedFiles.join(', '),
      status: 'running',
    })
    const items = await readRepoFiles(execPath, mentionedFiles)
    const parts: string[] = []
    for (const item of items) {
      const overlay = editMap.get(item.file)
      const body = overlay ? overlay.patchedContent : item.content
      parts.push(`--- FILE: ${item.file} ---\n${body.slice(0, 12000)}\n--- END FILE ---`)
    }
    preloadedBlock = parts.join('\n\n')
    updateLastTrace({ status: 'ok', durationMs: Date.now() - t0 })
  }

  const intentMode = classifyUserIntent(userInput, mentionedFiles, images, skill, params.forceIntentMode)

  if (!resumeCheckpoint && !resumeState && !resumeAlign && !alignMode && multiAgent && intentMode !== 'qa' && userInput.trim()) {
    const scout = await runScoutPhase({
      settings,
      execPath,
      userInput,
      mentionedFiles,
      isProtected: (f) => Boolean(matchesProtected(f, settings.protectedPaths)),
      signal,
      newId: tid,
      pushTrace,
      patchTrace: (id, patch) => {
        const index = traces.findIndex((trace) => trace.id === id)
        if (index >= 0) traces[index] = { ...traces[index], ...patch }
        onTraceUpdate([...traces])
      },
      onUsage: (u) => recordUsage(u, 450, 220),
    })
    if (scout.report) {
      preloadedBlock = [preloadedBlock, `[子 Agent 并行勘察汇总（共 ${scout.scouts} 路）]\n${scout.report}`]
        .filter(Boolean)
        .join('\n\n')
    }
  }

  const skillLines = skill
    ? [
        `[当前套用技能模板：${skill.name}]`,
        skill.constraints.trim() ? `编码红线：${skill.constraints.trim()}` : '',
        `单次修改最多涉及 ${skill.maxFiles} 个文件。`,
        skill.keepAssertions ? '严禁为了通过检查而删除或放宽原有测试断言/类型检查。' : '',
      ].filter(Boolean)
    : []

  const effectiveAlignMode = intentMode === 'coding' && alignMode

  const alignLines = effectiveAlignMode
    ? [
        '[当前处于：动手前先对齐模式]',
        '- 严格禁止调用 edit_file 或 create_file！',
        '- 请先使用 list_files / search_text / read_files 快速了解相关源码（1~2 步即可），然后必须调用 ask_alignment 工具输出目标复述与可勾选 To-Do 执行计划：',
        '  {"action":"ask_alignment","restatedGoal":"用你的话复述：你认为用户的核心目标与在解决什么问题","todos":["步骤1：具体排查/改动点","步骤2：核心修改","步骤3：运行测试验证"],"question":"每次只问1个最关键的澄清问题（聚焦未明确的取舍或边界）","options":["推荐方案A（推荐）","备选方案B","备选方案C"]}',
      ]
    : intentMode === 'qa'
      ? [
          '[当前处于：纯概念问答模式]',
          '- 开发者提出的是通用技术/概念问题，无需扫描或修改本地仓库。',
          '- 【重要】如果用户的真实意图是查看、分析或修改当前本地项目/代码/界面，严禁在回复中要求用户“切换可编辑模式”或自行编造不存在的界面按钮名称；请直接调用 {"action":"escalate_to_coding","reason":"简要说明为何需要转入工程执行"}，系统会自动无缝切换到工程执行模式继续处理。',
          '- 若确属通用问答，请直接用清晰、精准的中文（支持 Markdown）作答，直接输出 {"action":"final","summary":"..."} 或自然语言回复。',
        ]
      : intentMode === 'readonly'
        ? [
            '[当前处于：只读分析与受控浏览器模式]',
            '- 允许使用 list_files / search_text / read_files / git_status / git_diff / list_skills / web_search / fetch_url / browser_inspect / browser_interact，但严格禁止调用 edit_file / create_file / ssh_keygen / remote_repo_create 修改文件。',
            '- 当用户明确要求“打开/访问/操作某个网页或搜索信息”时，必须实际调用 browser_inspect / browser_interact / web_search 执行，严禁只回复一个 Markdown 链接敷衍了事。',
            '- 【重要】如果用户明确要求修改代码或创建文件，严禁自行编造不存在的界面模式名称；请直接调用 {"action":"escalate_to_coding","reason":"简要说明需要修改代码"} 自动转入工程执行模式。',
          ]
        : []

  const evidenceRule =
    intentMode !== 'coding'
      ? '- 如为问答/只读分析，给出准确结论后即可调用 final 汇报。'
      : requireEvidence
        ? '- 【只验收结果 · 讲实证】只要你调用了 edit_file 或 create_file 修改了代码，在 final 汇报前必须先在最终修改后调用 run_command 运行真实校验/测试（如 npx tsc --noEmit 或复现脚本），严禁口头宣称“已修好”。'
        : '- 如非纯问答，完成代码修改后尽量调用 run_command 执行校验命令确认无报错后再 final。'

  const systemPrompt = [
    `你是 StarArk 本地编码 Agent，当前工作项目为「${repo.name}」(分支: ${repo.branch}, 模式: ${repo.hasGit ? 'Git 仓库' : '普通目录'})。`,
    `当前写入策略：${
      writeMode === 'auto'
        ? '完全访问权限（自动写入本地工作区并直接执行常规命令，带备份可回滚）'
        : writeMode === 'smart'
          ? '帮我批准（常规项目修改自动落盘并留快照，仅对风险命令或外部访问请求批准）'
          : '请求批准（修改先进入变更审查台，沙箱可在 Worktree 中预演）'
    }。`,
    ...skillLines,
    ...alignLines,
    '',
    '你可以通过输出**单个 JSON 工具调用对象**来自主探索目录、搜索代码、读取文件、修改/新建文件或运行命令。工具列表：',
    '1. {"action":"list_files","reason":"查看项目文件列表"}',
    '2. {"action":"search_text","terms":["关键词1","关键词2"],"reason":"在项目中搜索文本"}',
    '3. {"action":"read_files","files":["相对路径1","相对路径2"],"reason":"读取源码内容"}',
    '4. {"action":"fetch_url","url":"https://...","reason":"读取技术文档或报错参考网页正文"}',
    '5. {"action":"ask_alignment","restatedGoal":"复述理解的目标","question":"每次只问1个问题","options":["选项1","选项2"]}',
    '6. {"action":"edit_file","file":"相对路径","search":"精确连续原文片段","replace":"修改后代码片段","reason":"修改已有文件"}',
    '7. {"action":"create_file","file":"相对路径","content":"完整新文件内容","reason":"新建文件"}',
    '8. {"action":"run_command","command":"npx tsc --noEmit","reason":"运行检查、测试或工程命令（高风险命令将请用户确认）"}',
    '9. {"action":"git_status","reason":"查看当前仓库分支与工作区变更文件状态"}',
    '10. {"action":"git_diff","reason":"查看当前工作区未提交的代码 Diff"}',
    '11. {"action":"list_skills","reason":"查看工作区已沉淀的自动化技能与规则"}',
    '12. {"action":"browser_inspect","url":"http://localhost:3000/","reason":"打开受控浏览器检查页面渲染DOM、可交互元素清单、Console报错、网络失败与实时画面"}',
    '13. {"action":"browser_interact","url":"http://localhost:3000/","steps":[{"type":"click","selector":"button"},{"type":"type","selector":"input","text":"test"},{"type":"hover","selector":".menu"},{"type":"select","selector":"select","value":"opt1"},{"type":"press_key","key":"Enter"},{"type":"scroll","deltaY":300},{"type":"wait","ms":500}],"reason":"在受控浏览器中执行点击/输入/悬停/选择/按键/滚动等交互并实时验证结果（外网域需用户确认）"}',
    '14. {"action":"ssh_inspect","reason":"检测本机 ~/.ssh 公钥与 gh CLI 登录状态"}',
    '14. {"action":"ssh_keygen","email":"your@email.com","reason":"为用户生成 ed25519 SSH 密钥对（不覆盖已有密钥）"}',
    '15. {"action":"remote_repo_create","repoName":"my-repo","visibility":"private","remoteUrl":"可选，留空则用 gh 创建","reason":"创建远端仓库、绑定 origin 并推送"}',
    '16. {"action":"final","summary":"用清晰自然的中文（支持简洁 Markdown）向开发者汇报你的分析结论、修改内容与实证数据"}',
    '17. {"action":"web_search","query":"搜索关键词","reason":"直接检索网页资讯、文档与报错方案（查资料优先用此工具，不要用浏览器搜搜索引擎以免触发验证码）"}',
    '',
    '工作准则：',
    '- 每次回复只输出一个 JSON 对象；' +
      (intentMode === 'coding'
        ? '在完成所有排查与修改之前，严禁只用纯自然语言回复或做口头承诺（如“我现在就查看…”），请直接输出工具 JSON；全部完成后再使用 action="final"。'
        : '如果你已经完成所有操作并准备回复用户，请使用 action="final"（或直接用纯自然语言回答问答类问题）。'),
    '- 修改已有文件前，必须先通过 read_files 确认过精确原文；search 必须逐字匹配（含缩进）。',
    evidenceRule,
  ].join('\n')

  const executeBrowserToolAction = async (
    actionName: 'browser_inspect' | 'browser_interact',
    act: Record<string, unknown>,
  ): Promise<string> => {
    const tBrowser = Date.now()
    const targetUrl = String(act.url ?? '').trim()
    type BrowserStep = {
      type: 'click' | 'hover' | 'type' | 'select' | 'press_key' | 'wait' | 'scroll'
      selector?: string
      text?: string
      value?: string
      key?: string
      ms?: number
      deltaY?: number
    }
    const steps: BrowserStep[] =
      actionName === 'browser_interact' && Array.isArray(act.steps) ? (act.steps as BrowserStep[]) : []

    pushTrace({
      id: tid(),
      tool: 'fetch_url',
      label: actionName === 'browser_interact' ? '受控浏览器交互验证' : '受控浏览器渲染检查',
      detail: targetUrl || 'url',
      status: 'running',
    })

    emitBrowserAutoOpen(targetUrl)
    const isTauriEnv = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
    const mirrorEmbedded = async (payload: Parameters<typeof execEmbeddedBrowserStep>[0]) => {
      if (!isTauriEnv) return
      const res = await execEmbeddedBrowserStep(payload)
      if (!res.ok && res.message.includes('尚未挂载')) {
        await new Promise((r) => setTimeout(r, 350))
        await execEmbeddedBrowserStep(payload)
      }
    }
    if (isTauriEnv) {
      await new Promise((r) => setTimeout(r, 420))
      void mirrorEmbedded({ action: 'open', url: targetUrl })
    }
    const totalSteps = 1 + steps.length
    const history: LiveStepHistoryItem[] = []
    emitLiveBrowserState({
      active: true,
      url: targetUrl,
      title: '',
      stepIndex: 0,
      totalSteps,
      stepLabel: `正在打开 ${targetUrl}`,
      status: 'running',
      screenshotDataUrl: '',
      consoleErrors: [],
      failedRequests: [],
      viewportWidth: 1280,
      viewportHeight: 800,
      history: [],
    })

    const sessionId = 'agent-live'
    const openRes = await liveBrowserAction({ sessionId, action: 'open', url: targetUrl })
    let cdpRes: ControlledBrowserResult
    let stepError = ''
    let latestInteractive = openRes.interactiveElements ?? []

    if (!openRes.ok) {
      emitLiveBrowserState({
        active: false,
        url: targetUrl,
        title: '',
        stepIndex: 0,
        totalSteps,
        stepLabel: `打开失败: ${openRes.message || '无法访问'}`,
        status: 'error',
        screenshotDataUrl: '',
        consoleErrors: [],
        failedRequests: [],
        viewportWidth: 1280,
        viewportHeight: 800,
        history,
        message: openRes.message,
      })
      cdpRes = {
        ok: false,
        url: targetUrl,
        title: '',
        textPreview: '',
        consoleErrors: [],
        failedRequests: [],
        screenshotDataUrl: '',
        message: openRes.message || '实时浏览器打开失败',
      }
    } else {
      let lastRes = openRes
      if (isTauriEnv) {
        void mirrorEmbedded({ action: 'show_cursor' })
      }
      history.push({
        stepIndex: 1,
        label: `打开 ${targetUrl}`,
        url: lastRes.url,
        title: lastRes.title,
        status: 'ok',
        screenshotDataUrl: lastRes.screenshotDataUrl,
        timestamp: Date.now(),
      })
      emitLiveBrowserState({
        active: steps.length > 0,
        url: lastRes.url,
        title: lastRes.title,
        stepIndex: 1,
        totalSteps,
        stepLabel: steps.length > 0 ? '页面已加载，准备执行交互' : '页面渲染检查完成',
        status: steps.length > 0 ? 'running' : (lastRes.consoleErrors?.length ? 'error' : 'ok'),
        screenshotDataUrl: lastRes.screenshotDataUrl,
        consoleErrors: lastRes.consoleErrors ?? [],
        failedRequests: lastRes.failedRequests ?? [],
        viewportWidth: lastRes.viewportWidth ?? 1280,
        viewportHeight: lastRes.viewportHeight ?? 800,
        history: [...history],
      })

      for (let i = 0; i < steps.length; i++) {
        const s = steps[i]
        const stepLabel =
          s.type === 'click'
            ? `点击 ${s.selector || '元素'}`
            : s.type === 'hover'
              ? `悬停 ${s.selector || '元素'}`
              : s.type === 'type'
                ? `输入 "${String(s.text ?? '').slice(0, 24)}"${s.selector ? ` 到 ${s.selector}` : ''}`
                : s.type === 'select'
                  ? `选择 ${s.value || s.text || ''} (${s.selector || ''})`
                  : s.type === 'press_key'
                    ? `按键 ${s.key || s.text || 'Enter'}`
                    : s.type === 'scroll'
                      ? '滚动页面'
                      : `等待 ${s.ms ?? 500}ms`
        emitLiveBrowserState({
          active: true,
          url: lastRes.url,
          title: lastRes.title,
          stepIndex: i + 1,
          totalSteps,
          stepLabel,
          status: 'running',
          screenshotDataUrl: lastRes.screenshotDataUrl,
          consoleErrors: lastRes.consoleErrors ?? [],
          failedRequests: lastRes.failedRequests ?? [],
          cursor: lastRes.cursor,
          highlightRect: lastRes.highlightRect,
          viewportWidth: lastRes.viewportWidth ?? 1280,
          viewportHeight: lastRes.viewportHeight ?? 800,
          history: [...history],
        })
        const stepRes = await liveBrowserAction({
          sessionId,
          action: s.type,
          selector: s.selector,
          text: s.text,
          value: s.value,
          key: s.key,
          ms: s.ms,
          deltaY: s.deltaY,
        })
        if (isTauriEnv) {
          void mirrorEmbedded({
            action: s.type,
            selector: s.selector,
            text: s.text,
            value: s.value,
            key: s.key,
            deltaY: s.deltaY,
          })
        }
        if (!stepRes.ok) {
          stepError = stepRes.message || `${stepLabel} 失败`
          history.push({
            stepIndex: i + 2,
            label: `${stepLabel} (失败)`,
            url: lastRes.url,
            title: lastRes.title,
            status: 'error',
            screenshotDataUrl: lastRes.screenshotDataUrl,
            timestamp: Date.now(),
          })
          emitLiveBrowserState({
            active: false,
            url: lastRes.url,
            title: lastRes.title,
            stepIndex: i + 1,
            totalSteps,
            stepLabel: `${stepLabel} 失败`,
            status: 'error',
            screenshotDataUrl: lastRes.screenshotDataUrl,
            consoleErrors: lastRes.consoleErrors ?? [],
            failedRequests: lastRes.failedRequests ?? [],
            viewportWidth: lastRes.viewportWidth ?? 1280,
            viewportHeight: lastRes.viewportHeight ?? 800,
            history: [...history],
            message: stepError,
          })
          break
        }
        lastRes = stepRes
        if (stepRes.interactiveElements?.length) latestInteractive = stepRes.interactiveElements
        const isLast = i === steps.length - 1
        history.push({
          stepIndex: i + 2,
          label: stepLabel,
          url: lastRes.url,
          title: lastRes.title,
          status: 'ok',
          screenshotDataUrl: lastRes.screenshotDataUrl,
          cursor: lastRes.cursor,
          highlightRect: lastRes.highlightRect,
          timestamp: Date.now(),
        })
        emitLiveBrowserState({
          active: !isLast,
          url: lastRes.url,
          title: lastRes.title,
          stepIndex: i + 2,
          totalSteps,
          stepLabel: isLast ? '所有交互步骤执行完成' : `已完成: ${stepLabel}`,
          status: isLast ? (lastRes.consoleErrors?.length ? 'error' : 'ok') : 'running',
          screenshotDataUrl: lastRes.screenshotDataUrl,
          consoleErrors: lastRes.consoleErrors ?? [],
          failedRequests: lastRes.failedRequests ?? [],
          cursor: lastRes.cursor,
          highlightRect: lastRes.highlightRect,
          viewportWidth: lastRes.viewportWidth ?? 1280,
          viewportHeight: lastRes.viewportHeight ?? 800,
          history: [...history],
        })
      }

      cdpRes = {
        ok: true,
        url: lastRes.url,
        title: lastRes.title,
        textPreview: stepError
          ? `[交互中断] ${stepError}\n当前页面摘要:\n${lastRes.textPreview ?? ''}`
          : (lastRes.textPreview ?? ''),
        consoleErrors: lastRes.consoleErrors ?? [],
        failedRequests: lastRes.failedRequests ?? [],
        screenshotDataUrl: lastRes.screenshotDataUrl,
        message: stepError || undefined,
      }
    }

    if (cdpRes.ok) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('starark:browser-verify', { detail: cdpRes }))
      }
      updateLastTrace({
        status: stepError || cdpRes.consoleErrors.length > 0 ? 'error' : 'ok',
        detail: stepError ? stepError : `ConsoleErrors=${cdpRes.consoleErrors.length} | Failed=${cdpRes.failedRequests.length}`,
        durationMs: Date.now() - tBrowser,
      })
      const elementsBlock = latestInteractive.length
        ? `\n可交互元素清单:\n${latestInteractive
            .map((el) => `[${el.index}] <${el.tag}${el.type ? ` type="${el.type}"` : ''}> "${el.text}"${el.href ? ` (href="${el.href}")` : ''} -> ${el.selector}`)
            .join('\n')}`
        : ''
      return [
        `URL: ${cdpRes.url}`,
        `Title: ${cdpRes.title || '(无)'}`,
        `ConsoleErrors: ${cdpRes.consoleErrors.length}${cdpRes.consoleErrors.length ? ` (${cdpRes.consoleErrors.slice(0, 3).join(' | ')})` : ''}`,
        `FailedRequests: ${cdpRes.failedRequests.length}`,
        ...(stepError ? [`StepError: ${stepError}`] : []),
        `渲染正文摘要:\n${cdpRes.textPreview}${elementsBlock}`,
      ].join('\n')
    }

    const br = await inspectBrowserPage(targetUrl)
    updateLastTrace({
      status: br.ok ? 'ok' : 'error',
      detail: br.ok ? `HTTP ${br.status} (fallback)` : '访问失败',
      durationMs: Date.now() - tBrowser,
    })
    return br.ok
      ? `HTTP ${br.status} | Title: ${br.title || '(无)'}\n(无头浏览器回退提示: ${cdpRes.message})\n正文摘要:\n${br.textPreview}`
      : `检查失败: ${cdpRes.message || br.message || '无法访问'}`
  }

  // Build multi-turn conversation messages or resume from checkpoint / pending command / alignment
  const conv: { role: 'user' | 'assistant'; content: string; images?: { mimeType?: string; dataUrl?: string }[] }[] = resumeCheckpoint
    ? [...resumeCheckpoint.convMessages]
    : resumeState
      ? [...resumeState.convMessages]
      : resumeAlign
        ? [...resumeAlign.convMessages]
        : []

  if (resumeCheckpoint) {
    onTraceUpdate([...traces])
    // Ensure last assistant tool call isn't dangling without a tool return
    if (conv.length > 0 && conv[conv.length - 1].role === 'assistant') {
      conv.push({ role: 'user', content: '[系统恢复] 上一步执行时页面/进程发生重载，请检查当前进度并继续完成任务。' })
    }
  } else if (resumeAlign) {
    onTraceUpdate([...traces])
    if (resumeAlign.startCoding) {
      pushTrace({ id: tid(), tool: 'ask_alignment', label: '目标已对齐，开始实施', detail: resumeAlign.userReply || '开发者已确认目标', status: 'ok' })
      conv.push({
        role: 'user',
        content: `[对齐已确认]${resumeAlign.userReply ? ` 开发者补充/选择：${resumeAlign.userReply}。` : ''} 现在可以开始修改代码并用真实命令验证。`,
      })
    } else {
      pushTrace({ id: tid(), tool: 'ask_alignment', label: '对齐回答', detail: resumeAlign.userReply, status: 'ok' })
      conv.push({
        role: 'user',
        content: `[开发者回答对齐问题] ${resumeAlign.userReply}\n请基于此更新理解：若仍有未明确的取舍，继续调用 ask_alignment 只问 1 个关键问题；若已充分对齐，也必须调用 ask_alignment 输出最终确认的 To-Do 清单让开发者点击「开始实施」，严禁只用纯文本回复“已准备好开始动手”就结束。`,
      })
    }
  } else if (resumeState) {
    onTraceUpdate([...traces])
    const cmd = resumeState.command
    const tCmd = Date.now()
    const pendingAct = resumeState.pendingAction
    const browserMatch = cmd.match(/^(browser_inspect|browser_interact)\s+(.+)$/i)
    const isBrowserResume =
      (pendingAct && (pendingAct.action === 'browser_inspect' || pendingAct.action === 'browser_interact')) ||
      Boolean(browserMatch)

    if (isBrowserResume) {
      const bAction: 'browser_inspect' | 'browser_interact' =
        pendingAct?.action === 'browser_interact' || browserMatch?.[1]?.toLowerCase() === 'browser_interact'
          ? 'browser_interact'
          : 'browser_inspect'
      if (resumeState.approved) {
        const actObj = pendingAct ?? { action: bAction, url: browserMatch?.[2]?.trim() ?? '' }
        const out = await executeBrowserToolAction(bAction, actObj)
        conv.push({ role: 'user', content: `[工具返回 ${bAction}]\n${out}` })
      } else {
        pushTrace({ id: tid(), tool: 'fetch_url', label: '浏览器访问被拒绝', detail: cmd, status: 'error' })
        conv.push({ role: 'user', content: `[工具返回 ${bAction}]\n开发者拒绝访问外部网页 \`${cmd}\`。请改用其他安全方式或直接向用户说明下一步建议。` })
      }
    } else if (resumeState.approved) {
      pushTrace({ id: tid(), tool: 'run_command', label: '执行已授权命令', detail: cmd, status: 'running' })
      const cr = await runRepoCommand(execPath, cmd)
      const snippet = (cr.stderr || cr.stdout).trim().slice(0, 600)
      evidenceList.push({ command: cmd, ok: cr.ok, exitCode: cr.exitCode, durationMs: cr.durationMs, snippet })
      if (editedThisTurn) verifiedAfterLastEdit = true
      const out = `[已授权命令 \`${cmd}\`] exitCode=${cr.exitCode} (${cr.durationMs}ms)\n${(cr.stderr || cr.stdout).slice(0, 3000)}`
      updateLastTrace({
        status: cr.ok ? 'ok' : 'error',
        detail: `${cmd} → ${cr.ok ? '通过' : `退出码 ${cr.exitCode}`}`,
        durationMs: Date.now() - tCmd,
      })
      conv.push({ role: 'user', content: `[工具返回 run_command]\n${out}` })
    } else {
      pushTrace({ id: tid(), tool: 'run_command', label: '命令被拒绝', detail: cmd, status: 'error' })
      conv.push({ role: 'user', content: `[工具返回 run_command]\n开发者拒绝执行命令 \`${cmd}\`。请改用其他安全方式或直接向用户说明下一步建议。` })
    }
  } else {
    const recentHistory = priorTurns.slice(-8)
    for (const turn of recentHistory) {
      const extra =
        turn.role === 'assistant' && turn.editedFiles?.length
          ? `\n[本轮已修改文件：${turn.editedFiles.join(', ')}]`
          : ''
      conv.push({ role: turn.role, content: `${turn.content}${extra}` })
    }

    const currentEditsList = Array.from(editMap.keys())
    const currentUserMsg = [
      userInput,
      currentEditsList.length > 0 ? `\n[当前会话已有待处理变更文件：${currentEditsList.join(', ')}]` : '',
      preloadedBlock ? `\n[开发者 @ 引用的文件内容]\n${preloadedBlock}` : '',
    ]
      .filter(Boolean)
      .join('\n')
    conv.push({
      role: 'user',
      content: currentUserMsg,
      ...(images.length > 0 ? { images: images.map((im) => ({ mimeType: im.mimeType, dataUrl: im.dataUrl })) } : {}),
    })
  }

  let finalSummary = ''
  let toolCallsThisTurn = 0
  let codingNudgeCount = 0
  const kind = providerKind(prov.id, prov.baseUrl, prov.kind)

  const saveCp = () => {
    if (!onCheckpoint) return
    onCheckpoint({
      convMessages: conv.map((m) => ({ role: m.role, content: m.content })),
      traces: [...traces],
      skillId: skill?.id,
      editedThisTurn,
      verifiedAfterLastEdit,
      evidence: [...evidenceList],
      resumeCount: resumeCountBase,
      updatedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    })
  }
  saveCp()

  for (let step = 0; step < MAX_LOOP_STEPS; step++) {
    if (signal?.aborted) {
      const rebuilt = rebuildWorkspaceDiffs(editMap)
      return { ok: false, aborted: true, summary: '', traces, ...rebuilt, autoApplied: autoAppliedThisTurn }
    }

    const modelLimit = getModelContextLimit(route.model)
    const autoComp = autoCompactLoopMessages(systemPrompt, conv, modelLimit)
    if (autoComp.compacted) {
      conv.splice(0, conv.length, ...autoComp.messages)
      pushTrace({
        id: tid(),
        tool: 'list_files',
        label: '上下文自动压缩',
        detail: `已折叠 ${autoComp.compressedItems} 处早期上下文（节省 ~${formatTokenCount(autoComp.savedTokens)} tokens）`,
        status: 'ok',
      })
      saveCp()
    }

    let retryNoticeTraceId: string | null = null
    let res = await callProviderChatWithRetry({
      kind,
      baseUrl: prov.baseUrl,
      apiKey: prov.apiKey,
      model: route.model,
      strength: route.strength,
      systemPrompt,
      messages: conv,
      signal,
      onRetryNotice: (notice) => {
        if (retryNoticeTraceId) {
          const idx = traces.findIndex((x) => x.id === retryNoticeTraceId)
          if (idx >= 0) traces[idx] = { ...traces[idx], detail: notice }
          onTraceUpdate([...traces])
        } else {
          retryNoticeTraceId = tid()
          pushTrace({ id: retryNoticeTraceId, tool: 'list_files', label: '上游模型退避重试', detail: notice, status: 'running' })
        }
      },
    })
    if (retryNoticeTraceId) {
      const idx = traces.findIndex((x) => x.id === retryNoticeTraceId)
      if (idx >= 0) {
        traces[idx] = {
          ...traces[idx],
          status: res.ok ? 'ok' : 'error',
          detail: res.ok ? '上游重试成功，已恢复执行' : traces[idx].detail,
        }
      }
      onTraceUpdate([...traces])
    }

    if (!res.ok && !signal?.aborted && settings.fallbackRoute?.providerId && settings.fallbackRoute?.model) {
      const fbProv = settings.providers.find((p) => p.id === settings.fallbackRoute?.providerId && p.enabled)
      const fbModel = settings.fallbackRoute.model
      if (fbProv && (fbProv.id !== prov.id || fbModel !== route.model)) {
        pushTrace({
          id: tid(),
          tool: 'list_files',
          label: '自动切换备用模型',
          detail: `主力模型异常 (${res.errorCode ?? 'error'})，已自动降级至 ${fbProv.name} · ${fbModel}`,
          status: 'running',
        })
        const fbKind = providerKind(fbProv.id, fbProv.baseUrl, fbProv.kind)
        res = await callProviderChatWithRetry({
          kind: fbKind,
          baseUrl: fbProv.baseUrl,
          apiKey: fbProv.apiKey,
          model: fbModel,
          strength: settings.fallbackRoute.strength ?? route.strength,
          systemPrompt,
          messages: conv,
          signal,
        })
        updateLastTrace({
          status: res.ok ? 'ok' : 'error',
          detail: res.ok ? `已由备用模型 ${fbModel} 接管完成` : `备用模型仍失败: ${res.message}`,
          durationMs: 0,
        })
      }
    }

    if (signal?.aborted || res.message === '请求已取消') {
      const rebuilt = rebuildWorkspaceDiffs(editMap)
      return { ok: false, aborted: true, summary: '', traces, ...rebuilt, autoApplied: autoAppliedThisTurn }
    }

    if (!res.ok) {
      const rebuilt = rebuildWorkspaceDiffs(editMap)
      return {
        ok: false,
        summary: '',
        traces,
        ...rebuilt,
        autoApplied: autoAppliedThisTurn,
        error: res.message,
        errorCode: res.errorCode,
        usage: turnUsage.calls > 0 ? turnUsage : undefined,
      }
    }

    recordUsage(res.usage, estimatePromptTokens(systemPrompt, conv), estimateTokens(res.content))

    const rawText = res.content.trim()
    const act = parseActionJson(rawText)

    // Plain natural language reply or explicit final action -> enforce evidence if edits happened!
    if (!act || act.action === 'final') {
      const candidateText = act ? String(act.summary ?? '').trim() : rawText
      if (effectiveAlignMode && codingNudgeCount < 2 && step < MAX_LOOP_STEPS - 2) {
        codingNudgeCount++
        conv.push({ role: 'assistant', content: rawText })
        conv.push({
          role: 'user',
          content:
            '[系统拦截] 当前处于「动手前先对齐」阶段，不能只用纯文本回复“已对齐/准备开始动手”就结束。请调用 {"action":"ask_alignment",...} 输出目标复述与 To-Do 清单，以便开发者确认并点击开始实施。',
        })
        continue
      }
      if (
        intentMode === 'coding' &&
        !effectiveAlignMode &&
        toolCallsThisTurn === 0 &&
        !editedThisTurn &&
        codingNudgeCount < 2 &&
        step < MAX_LOOP_STEPS - 2 &&
        (!act || /(我现在就|我这就|接下来我将|开始查看|开始排查|准备开始|进入执行阶段|提交变更供|立即查看|先查看|让我先)/.test(candidateText))
      ) {
        codingNudgeCount++
        conv.push({ role: 'assistant', content: rawText })
        conv.push({
          role: 'user',
          content:
            '[系统拦截] 你当前处于工程执行模式，禁止只输出口头承诺（如“我现在就查看…”）而不调用工具。请立即输出单个 JSON 工具调用（例如 {"action":"search_text","terms":[...],"reason":"..."} 或 {"action":"list_files","reason":"..."}）开始实际排查与修改。',
        })
        continue
      }
      if (requireEvidence && editedThisTurn && !verifiedAfterLastEdit && step < MAX_LOOP_STEPS - 2) {
        conv.push({ role: 'assistant', content: rawText })
        conv.push({
          role: 'user',
          content: `[实证验收拦截] 你本轮修改了源码，但尚未在最终修改后调用 run_command 执行实际校验/测试（如 \`${settings.defaultTestCmd}\`）。讲实证不接受口头宣称“已修好”，请立即运行校验命令取得退出码与实际输出后再汇报。`,
        })
        continue
      }
      finalSummary = candidateText
      break
    }

    toolCallsThisTurn++
    conv.push({ role: 'assistant', content: rawText })
    const actionName = String(act.action)
    const tStart = Date.now()
    let toolOutput = ''

    if (actionName === 'escalate_to_coding') {
      if (intentMode === 'coding') {
        toolOutput = '当前已处于工程执行模式，请直接继续使用工具完成任务。'
        conv.push({ role: 'user', content: `[工具返回 escalate_to_coding]\n${toolOutput}` })
        continue
      }
      const escalateReason = String(act.reason ?? '识别到需要分析或修改当前项目').trim()
      pushTrace({
        id: tid(),
        tool: 'ask_alignment',
        label: '自动转入工程执行',
        detail: escalateReason.slice(0, 80),
        status: 'ok',
      })
      const prefixTraces = [...traces]
      const escalated = await runAutonomousAgentTurn({
        ...params,
        existingWorktreePath: activeWorktreePath,
        forceIntentMode: 'coding',
        onTraceUpdate: (nextTraces) => onTraceUpdate([...prefixTraces, ...nextTraces]),
      })
      return {
        ...escalated,
        traces: [...prefixTraces, ...escalated.traces],
        usage:
          turnUsage.calls > 0 && escalated.usage
            ? mergeTokenUsage(turnUsage, escalated.usage)
            : escalated.usage ?? (turnUsage.calls > 0 ? turnUsage : undefined),
      }
    }

    if (actionName === 'ask_alignment') {
      const restatedGoal = String(act.restatedGoal ?? '正在对齐本次开发目标与问题边界').trim()
      const question = String(act.question ?? '请确认是否按上述目标与 To-Do 清单开始实施？').trim()
      const options = Array.isArray(act.options) && act.options.length > 0
        ? act.options.map((x) => String(x)).slice(0, 4)
        : ['按此 To-Do 清单开始实施', '先调整方案再确认']
      const todos = Array.isArray(act.todos)
        ? act.todos
            .map((t, idx) => ({
              id: `todo-${idx}-${Date.now()}`,
              text: String(t).trim(),
              checked: true,
            }))
            .filter((t) => Boolean(t.text))
            .slice(0, 8)
        : []
      pushTrace({ id: tid(), tool: 'ask_alignment', label: '动手前目标对齐', detail: restatedGoal.slice(0, 60), status: 'ok' })
      const rebuilt = rebuildWorkspaceDiffs(editMap)
      return {
        ok: true,
        intentMode,
        pendingAlignment: {
          restatedGoal,
          question,
          options,
          todos,
          convMessages: conv,
          skillId: skill?.id,
          traces: [...traces],
        },
        summary: '',
        traces,
        ...rebuilt,
        autoApplied: autoAppliedThisTurn,
        evidence: evidenceList,
      }
    }

    if (actionName === 'list_files') {
      pushTrace({ id: tid(), tool: 'list_files', label: '扫描项目文件结构', detail: String(act.reason ?? repo.name), status: 'running' })
      const scan = await scanProjectFiles(execPath)
      toolOutput = scan.ok
        ? `共扫描到 ${scan.files.length} 个文件：\n${scan.files.slice(0, 120).join('\n')}${scan.gitDiff ? `\n\n[当前 git diff 摘要]\n${scan.gitDiff.slice(0, 2000)}` : ''}`
        : `扫描失败：${scan.message ?? '未知错误'}`
      updateLastTrace({
        status: scan.ok ? 'ok' : 'error',
        detail: scan.ok ? `发现 ${scan.files.length} 个文件` : (scan.message ?? '扫描失败'),
        durationMs: Date.now() - tStart,
      })
    } else if (actionName === 'search_text') {
      const terms = Array.isArray(act.terms) ? act.terms.map((x) => String(x)).filter(Boolean).slice(0, 8) : []
      pushTrace({ id: tid(), tool: 'search_text', label: `搜索关键词`, detail: terms.join(', ') || '无关键词', status: 'running' })
      const hits = terms.length > 0 ? await searchProjectText(execPath, terms) : []
      toolOutput =
        hits.length > 0
          ? hits.slice(0, 40).map((h) => `${h.file}:${h.line}: ${h.text}`).join('\n')
          : '未搜索到匹配行。'
      updateLastTrace({
        status: 'ok',
        detail: `${terms.join(', ')} → 命中 ${hits.length} 处`,
        durationMs: Date.now() - tStart,
      })
    } else if (actionName === 'read_files') {
      const files = Array.isArray(act.files)
        ? act.files.map((x) => String(x).replace(/\\/g, '/').replace(/^\.\//, '').trim()).filter(Boolean).slice(0, 6)
        : []
      const blocked = files.find((f) => matchesProtected(f, settings.protectedPaths))
      pushTrace({ id: tid(), tool: 'read_files', label: `读取源码 (${files.length})`, detail: files.join(', '), status: 'running' })
      if (blocked) {
        toolOutput = `拒绝读取受保护路径：${blocked}`
        updateLastTrace({ status: 'error', detail: toolOutput, durationMs: Date.now() - tStart })
      } else if (files.length === 0) {
        toolOutput = '未提供文件路径。'
        updateLastTrace({ status: 'error', detail: toolOutput, durationMs: Date.now() - tStart })
      } else {
        const items = await readRepoFiles(execPath, files)
        const blocks = items.map((it) => {
          const overlay = editMap.get(it.file)
          if (overlay) {
            return `--- FILE (含当前未落盘修改): ${it.file} ---\n${overlay.patchedContent.slice(0, 14000)}\n--- END FILE ---`
          }
          if (it.truncated) return `--- FILE: ${it.file} ---\n[文件过大被安全截断]`
          return `--- FILE: ${it.file} ---\n${it.content.slice(0, 14000)}\n--- END FILE ---`
        })
        // Also check newly created virtual files not yet on disk
        for (const f of files) {
          if (!items.some((it) => it.file === f) && editMap.has(f)) {
            blocks.push(`--- FILE (新建草稿): ${f} ---\n${editMap.get(f)!.patchedContent.slice(0, 14000)}\n--- END FILE ---`)
          }
        }
        toolOutput = blocks.length > 0 ? blocks.join('\n\n') : `未找到文件：${files.join(', ')}`
        updateLastTrace({ status: blocks.length > 0 ? 'ok' : 'error', durationMs: Date.now() - tStart })
      }
    } else if (actionName === 'edit_file') {
      if (intentMode === 'readonly' || alignMode) {
        toolOutput = intentMode === 'readonly'
          ? '[只读分析模式] 当前为只读咨询，禁止修改文件；如需修改请点击「按工程任务继续执行」。'
          : '[对齐模式限制] 当前处于动手前对齐阶段，禁止修改文件；请先调用 ask_alignment 向开发者复述目标并确认后再动手。'
        pushTrace({ id: tid(), tool: 'edit_file', label: '对齐阶段已拦截写入', detail: String(act.file ?? ''), status: 'error' })
        conv.push({ role: 'user', content: `[工具返回 ${actionName}]\n${toolOutput}` })
        continue
      }
      const file = String(act.file ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim()
      const search = String(act.search ?? '')
      const replace = String(act.replace ?? '')
      pushTrace({ id: tid(), tool: 'edit_file', label: '修改文件', detail: file || '未知文件', status: 'running' })

      const prot = matchesProtected(file, settings.protectedPaths)
      if (!file) {
        toolOutput = '缺少 file 参数。'
        updateLastTrace({ status: 'error', detail: toolOutput, durationMs: Date.now() - tStart })
      } else if (prot) {
        toolOutput = `安全红线拦截：${file} 命中受保护规则「${prot}」`
        updateLastTrace({ status: 'error', detail: toolOutput, durationMs: Date.now() - tStart })
      } else {
        let entry = editMap.get(file)
        if (!entry) {
          const items = await readRepoFiles(execPath, [file])
          const found = items.find((i) => i.file === file) ?? items[0]
          if (!found) {
            toolOutput = `文件不存在或无法读取：${file}`
            updateLastTrace({ status: 'error', detail: toolOutput, durationMs: Date.now() - tStart })
            conv.push({ role: 'user', content: `[工具返回 ${actionName}]\n${toolOutput}` })
            continue
          }
          entry = { file: found.file, originalContent: found.content, patchedContent: found.content, isNew: false }
        }
        const applied = applySearchReplace(entry.patchedContent, search, replace)
        if (!applied.ok) {
          toolOutput = `补丁匹配失败：${file} 中未找到逐字匹配的 search 片段，请先 read_files 确认最新原文后再重试。`
          updateLastTrace({ status: 'error', detail: `${file} 片段未命中`, durationMs: Date.now() - tStart })
        } else {
          entry.patchedContent = applied.next
          editMap.set(entry.file, entry)
          editedThisTurn = true
          verifiedAfterLastEdit = false
          if (writeMode === 'auto' || writeMode === 'smart' || isIsolatedWt) {
            const firstTouch = !diskWrittenThisRun.has(entry.file)
            const wr = await applyFilePatches(
              execPath,
              isIsolatedWt ? `${threadId}-wt` : threadId,
              [{ file: entry.file, content: entry.patchedContent }],
              firstTouch && !isIsolatedWt
                ? { expectedOriginals: [{ file: entry.file, expectedContent: entry.originalContent, isNew: entry.isNew }] }
                : undefined,
            )
            if (wr.ok) {
              diskWrittenThisRun.add(entry.file)
              if (!isIsolatedWt && (writeMode === 'auto' || writeMode === 'smart')) autoAppliedThisTurn = true
              toolOutput = isIsolatedWt
                ? `已在独立 Worktree 沙箱中更新 ${entry.file}（主工作区零污染，完成后待用户点击合入）。`
                : `已修改并直接写入工作区：${entry.file}`
            } else {
              toolOutput = `修改已暂存但写入失败：${wr.message}`
            }
          } else {
            toolOutput = `已生成 ${entry.file} 补丁并放入 Changed 列表（尚未写入磁盘）。`
          }
          const rebuilt = rebuildWorkspaceDiffs(editMap)
          onWorkspaceUpdate(rebuilt.files, rebuilt.fileEdits, autoAppliedThisTurn)
          updateLastTrace({
            status: 'ok',
            detail: `${entry.file}${isIsolatedWt ? ' (Worktree 隔离)' : writeMode === 'auto' || writeMode === 'smart' ? ' (已落盘)' : ' (待确认)'}`,
            durationMs: Date.now() - tStart,
          })
        }
      }
    } else if (actionName === 'create_file') {
      if (intentMode === 'readonly' || alignMode) {
        toolOutput = intentMode === 'readonly'
          ? '[只读分析模式] 当前为只读咨询，禁止新建文件。'
          : '[对齐模式限制] 当前处于动手前对齐阶段，禁止新建文件；请先调用 ask_alignment 向开发者确认目标后再动手。'
        pushTrace({ id: tid(), tool: 'create_file', label: '对齐阶段已拦截新建', detail: String(act.file ?? ''), status: 'error' })
        conv.push({ role: 'user', content: `[工具返回 ${actionName}]\n${toolOutput}` })
        continue
      }
      const file = String(act.file ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim()
      const content = String(act.content ?? '')
      pushTrace({ id: tid(), tool: 'create_file', label: '新建文件', detail: file, status: 'running' })
      const prot = matchesProtected(file, settings.protectedPaths)
      if (!file || !content) {
        toolOutput = '新建文件需要提供有效的 file 与 content。'
        updateLastTrace({ status: 'error', detail: toolOutput, durationMs: Date.now() - tStart })
      } else if (prot) {
        toolOutput = `安全红线拦截：${file} 命中受保护规则「${prot}」`
        updateLastTrace({ status: 'error', detail: toolOutput, durationMs: Date.now() - tStart })
      } else {
        const entry: FileEditPayload = { file, originalContent: '', patchedContent: content, isNew: true }
        editMap.set(file, entry)
        editedThisTurn = true
        verifiedAfterLastEdit = false
        if (writeMode === 'auto' || writeMode === 'smart' || isIsolatedWt) {
          const firstTouch = !diskWrittenThisRun.has(file)
          const wr = await applyFilePatches(
            execPath,
            isIsolatedWt ? `${threadId}-wt` : threadId,
            [{ file, content }],
            firstTouch && !isIsolatedWt
              ? { expectedOriginals: [{ file, expectedContent: '', isNew: true }] }
              : undefined,
          )
          if (wr.ok) {
            diskWrittenThisRun.add(file)
            if (!isIsolatedWt && (writeMode === 'auto' || writeMode === 'smart')) autoAppliedThisTurn = true
            toolOutput = isIsolatedWt ? `已在独立 Worktree 沙箱中新建 ${file}` : `已新建并写入工作区：${file}`
          } else {
            toolOutput = `写入失败：${wr.message}`
          }
        } else {
          toolOutput = `已生成新建文件草稿 ${file}（尚未写入磁盘）。`
        }
        const rebuilt = rebuildWorkspaceDiffs(editMap)
        onWorkspaceUpdate(rebuilt.files, rebuilt.fileEdits, autoAppliedThisTurn)
        updateLastTrace({
          status: 'ok',
          detail: `${file}${isIsolatedWt ? ' (Worktree 隔离)' : writeMode === 'auto' || writeMode === 'smart' ? ' (已落盘)' : ' (待确认)'}`,
          durationMs: Date.now() - tStart,
        })
      }
    } else if (actionName === 'web_search') {
      const query = String(act.query ?? '').trim()
      const limit = Number(act.limit ?? 6)
      pushTrace({ id: tid(), tool: 'fetch_url', label: '搜索网页资讯', detail: query, status: 'running' })
      const sr = await searchWebContent(query, limit)
      toolOutput = sr.ok
        ? `搜索引擎: ${sr.engine}\n` +
          sr.results
            .map((r, idx) => `[${idx + 1}] ${r.title}\nURL: ${r.url}\n摘要: ${r.snippet || '(无摘要)'}`)
            .join('\n\n')
        : `搜索失败：${sr.message || '未获取到结果'}`
      updateLastTrace({
        status: sr.ok ? 'ok' : 'error',
        detail: sr.ok ? `${sr.engine} 返回 ${sr.results.length} 条结果` : (sr.message || '搜索失败'),
        durationMs: Date.now() - tStart,
      })
    } else if (actionName === 'fetch_url') {
      const url = String(act.url ?? '').trim()
      pushTrace({ id: tid(), tool: 'fetch_url', label: '读取网页/文档', detail: url, status: 'running' })
      const wr = await fetchUrlContent(url)
      toolOutput = wr.ok
        ? `[网页标题] ${wr.title || url}\n[正文内容]\n${wr.content}`
        : `抓取失败：${wr.message}`
      updateLastTrace({
        status: wr.ok ? 'ok' : 'error',
        detail: wr.ok ? `${wr.title || url} (${wr.message})` : wr.message,
        durationMs: Date.now() - tStart,
      })
    } else if (actionName === 'run_command') {
      const cmd = String(act.command ?? settings.defaultTestCmd).trim()
      const pendingList = Array.from(editMap.values())
      const useTempWorktree = !isIsolatedWt && writeMode === 'patch' && pendingList.length > 0 && Boolean(repo.hasGit && repo.hasCommits)
      const autoWriteTrusted = (writeMode === 'auto' || isIsolatedWt) && settings.securityLevel !== 'L1' && !isCatastrophicCommand(cmd)
      const allowedAutomatically = useTempWorktree || autoWriteTrusted || isSafeAutoCommand(cmd, settings.defaultTestCmd, approvedCommands)
      if (!allowedAutomatically) {
        const rebuilt = rebuildWorkspaceDiffs(editMap)
        return {
          ok: true,
          pendingCommand: {
            command: cmd,
            reason: String(act.reason ?? 'Agent 需要执行该本地命令以继续任务'),
            convMessages: conv,
            priorTurnsCount: priorTurns.length,
            skillId: skill?.id,
            traces: [...traces],
          },
          summary: '',
          traces,
          ...rebuilt,
          autoApplied: autoAppliedThisTurn,
        }
      }
      pushTrace({
        id: tid(),
        tool: useTempWorktree || isIsolatedWt ? 'sandbox_verify' : 'run_command',
        label: isIsolatedWt ? '独立 Worktree 执行命令' : useTempWorktree ? 'Worktree 沙箱校验' : '运行本地命令',
        detail: cmd,
        status: 'running',
      })
      if (useTempWorktree) {
        const vr = await sandboxWorktreeVerify(
          repo.path,
          cmd,
          pendingList.map((e) => ({ file: e.file, content: e.patchedContent })),
        )
        const snippet = (vr.stderr || vr.stdout || vr.message).trim().slice(0, 600)
        evidenceList.push({ command: `Worktree: ${cmd}`, ok: vr.ok, exitCode: vr.exitCode, durationMs: vr.durationMs, snippet })
        if (editedThisTurn) verifiedAfterLastEdit = true
        toolOutput = `[Worktree 隔离沙箱执行 \`${cmd}\`] ok=${vr.ok}, exitCode=${vr.exitCode}\n${vr.message}\n${(vr.stderr || vr.stdout).slice(0, 3000)}`
        updateLastTrace({
          status: vr.ok ? 'ok' : 'error',
          detail: `${cmd} → ${vr.ok ? '通过' : `退出码 ${vr.exitCode}`}`,
          durationMs: Date.now() - tStart,
        })
      } else {
        let streamBuf = ''
        let activeRunId = ''
        params.onCommandStream?.({ command: cmd, output: '', running: true })
        const cr = await runRepoCommandStream(execPath, cmd, {
          onStart: (runId) => {
            activeRunId = runId
            params.onCommandStream?.({ runId, command: cmd, output: streamBuf, running: true })
          },
          onChunk: (text) => {
            streamBuf = (streamBuf + text).slice(-6000)
            params.onCommandStream?.({ runId: activeRunId, command: cmd, output: streamBuf, running: true })
          },
        })
        params.onCommandStream?.(null)
        const snippet = (cr.stderr || cr.stdout).trim().slice(0, 600)
        evidenceList.push({ command: isIsolatedWt ? `TaskWorktree: ${cmd}` : cmd, ok: cr.ok, exitCode: cr.exitCode, durationMs: cr.durationMs, snippet })
        if (editedThisTurn) verifiedAfterLastEdit = true
        const note = !isIsolatedWt && writeMode === 'patch' && pendingList.length > 0 ? '\n(注：当前为审阅模式且非 Git Worktree，此命令针对磁盘当前文件执行)' : ''
        toolOutput = `[${isIsolatedWt ? 'Task Worktree ' : ''}命令 \`${cmd}\`] exitCode=${cr.exitCode} (${cr.durationMs}ms)\n${(cr.stderr || cr.stdout).slice(0, 3000)}${note}`
        updateLastTrace({
          status: cr.ok ? 'ok' : 'error',
          detail: `${cmd} → ${cr.ok ? '通过' : `退出码 ${cr.exitCode}`}`,
          durationMs: Date.now() - tStart,
        })
      }
    } else if (actionName === 'git_status' || actionName === 'git_diff') {
      const mode = actionName === 'git_diff' ? 'diff' : 'status'
      pushTrace({ id: tid(), tool: 'read_files', label: mode === 'diff' ? '读取 Git Diff' : '检查 Git 状态', detail: repo.name, status: 'running' })
      const gr = await inspectRepoGit(execPath, mode)
      toolOutput = gr.output
      updateLastTrace({ status: gr.ok ? 'ok' : 'error', detail: gr.ok ? '已完成' : '检查失败', durationMs: Date.now() - tStart })
    } else if (actionName === 'list_skills') {
      pushTrace({ id: tid(), tool: 'list_files', label: '读取工作区技能库', detail: 'skills', status: 'running' })
      const all = params.skills ?? (skill ? [skill] : [])
      toolOutput = all.length > 0
        ? all.map((s) => `- ${s.name} (${s.enabled ? '已启用' : '已停用'}): ${s.desc}`).join('\n')
        : '当前工作区暂无已配置的技能模板'
      updateLastTrace({ status: 'ok', detail: `共 ${all.length} 项技能`, durationMs: Date.now() - tStart })
    } else if (actionName === 'browser_inspect' || actionName === 'browser_interact') {
      const targetUrl = String(act.url ?? '').trim()
      const isLocalDev = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(targetUrl)
      const descCmd = `browser_${actionName === 'browser_interact' ? 'interact' : 'inspect'} ${targetUrl}`
      if (!isLocalDev && writeMode !== 'auto' && settings.securityLevel !== 'L3' && !approvedCommands.includes(descCmd)) {
        const rebuilt = rebuildWorkspaceDiffs(editMap)
        return {
          ok: true,
          pendingCommand: {
            command: descCmd,
            reason: String(act.reason ?? 'Agent 请求访问外部网页执行受控浏览器检查'),
            convMessages: conv,
            priorTurnsCount: priorTurns.length,
            skillId: skill?.id,
            traces: [...traces],
            pendingAction: { ...act, action: actionName },
          },
          summary: '',
          traces,
          ...rebuilt,
          autoApplied: autoAppliedThisTurn,
        }
      }
      toolOutput = await executeBrowserToolAction(actionName, act)
    } else if (actionName === 'ssh_inspect') {
      pushTrace({ id: tid(), tool: 'read_files', label: '检测本机 SSH 与 gh 状态', detail: '~/.ssh & gh', status: 'running' })
      const sr = await inspectGitSshAndGh()
      toolOutput = JSON.stringify(sr, null, 2)
      updateLastTrace({
        status: sr.ok ? 'ok' : 'error',
        detail: sr.hasKey ? `已检测到 ${sr.keyType} 公钥` : '未检测到 SSH 公钥',
        durationMs: Date.now() - tStart,
      })
    } else if (actionName === 'ssh_keygen') {
      const email = String(act.email ?? 'starark@local').trim()
      const descCmd = `ssh-keygen -t ed25519 -C "${email}"`
      if (writeMode !== 'auto' && settings.securityLevel !== 'L3' && !approvedCommands.includes(descCmd)) {
        const rebuilt = rebuildWorkspaceDiffs(editMap)
        return {
          ok: true,
          pendingCommand: {
            command: descCmd,
            reason: String(act.reason ?? '生成本地 ed25519 SSH 密钥对'),
            convMessages: conv,
            priorTurnsCount: priorTurns.length,
            skillId: skill?.id,
            traces: [...traces],
          },
          summary: '',
          traces,
          ...rebuilt,
          autoApplied: autoAppliedThisTurn,
        }
      }
      pushTrace({ id: tid(), tool: 'run_command', label: '生成 SSH 密钥', detail: email, status: 'running' })
      const kr = await generateSshKey(email)
      toolOutput = `${kr.message}\nkeyPath: ${kr.keyPath}\npublicKey: ${kr.publicKey}`
      updateLastTrace({ status: kr.ok ? 'ok' : 'error', detail: kr.ok ? '已生成/读取公钥' : '生成失败', durationMs: Date.now() - tStart })
    } else if (actionName === 'remote_repo_create') {
      const rName = String(act.repoName ?? repo.name).trim()
      const vis = String(act.visibility ?? 'private') === 'public' ? 'public' : 'private'
      const rUrl = String(act.remoteUrl ?? '').trim()
      const descCmd = rUrl ? `git remote add origin ${rUrl} && git push -u origin HEAD` : `gh repo create ${rName} --${vis} --source=. --push`
      if (writeMode !== 'auto' && settings.securityLevel !== 'L3' && !approvedCommands.includes(descCmd)) {
        const rebuilt = rebuildWorkspaceDiffs(editMap)
        return {
          ok: true,
          pendingCommand: {
            command: descCmd,
            reason: String(act.reason ?? '创建或绑定远端 Git 仓库并推送'),
            convMessages: conv,
            priorTurnsCount: priorTurns.length,
            skillId: skill?.id,
            traces: [...traces],
          },
          summary: '',
          traces,
          ...rebuilt,
          autoApplied: autoAppliedThisTurn,
        }
      }
      pushTrace({ id: tid(), tool: 'run_command', label: '创建并绑定远端仓库', detail: rUrl || rName, status: 'running' })
      const rr = await createOrBindRemoteRepo({ path: execPath, repoName: rName, visibility: vis, remoteUrl: rUrl })
      toolOutput = `${rr.message}${rr.remoteUrl ? `\norigin: ${rr.remoteUrl}` : ''}`
      updateLastTrace({ status: rr.ok ? 'ok' : 'error', detail: rr.ok ? '已绑定并推送' : '创建失败', durationMs: Date.now() - tStart })
    } else {
      toolOutput = `未知 action "${actionName}"，请从 list_files / search_text / read_files / web_search / fetch_url / git_status / git_diff / list_skills / browser_inspect / browser_interact / ssh_inspect / ssh_keygen / remote_repo_create / edit_file / create_file / run_command / final 中选择。`
    }

    conv.push({ role: 'user', content: `[工具返回 ${actionName}]\n${toolOutput}` })
    saveCp()
  }

  if (!finalSummary) {
    const edited = Array.from(editMap.keys())
    finalSummary =
      edited.length > 0
        ? `已完成源码分析与修改，共涉及 ${edited.length} 个文件（${edited.join('、')}），请在右侧「变更审查台」查看 Diff 并决定是否写入/保留。`
        : '已完成本轮分析步骤。如需我继续修改代码或执行验证，请直接补充要求。'
  }

  if (multiAgent && editedThisTurn && editMap.size > 0 && !alignMode && !signal?.aborted) {
    const reviewDigest = await runReviewer({
      settings,
      edits: Array.from(editMap.values()),
      userInput,
      signal,
      newId: tid,
      pushTrace,
      patchTrace: (id, patch) => {
        const idx = traces.findIndex((x) => x.id === id)
        if (idx >= 0) traces[idx] = { ...traces[idx], ...patch }
        onTraceUpdate([...traces])
      },
      onUsage: (u) => recordUsage(u, 800, 180),
    })
    if (reviewDigest && !/^未发现明显问题/.test(reviewDigest)) {
      finalSummary = `${finalSummary}\n\n### 子 Agent 交叉审查建议\n${reviewDigest}`
    }
  }

  const rebuilt = rebuildWorkspaceDiffs(editMap)
  return {
    ok: true,
    intentMode,
    summary: finalSummary,
    traces,
    ...rebuilt,
    autoApplied: autoAppliedThisTurn,
    evidence: evidenceList,
    unverifiedEdits: editedThisTurn && !verifiedAfterLastEdit,
    usage: turnUsage.calls > 0 ? turnUsage : undefined,
  }
}

export interface TerminologyEnhancement {
  ok: boolean
  enhanced: string
  terms: { colloquial: string; technical: string; note: string }[]
  error?: string
}

export async function enhancePromptWithTerminology(
  rawText: string,
  settings: WorkbenchSettings,
): Promise<TerminologyEnhancement> {
  const fastRoute = settings.routes.fast
  const fastProv = settings.providers.find((p) => p.id === fastRoute.providerId && p.enabled)
  const codingRoute = settings.routes.coding
  const codingProv = settings.providers.find((p) => p.id === codingRoute.providerId && p.enabled)

  const useFast = fastProv && fastRoute.model && (fastProv.isLocal || fastProv.apiKey.trim())
  const prov = useFast ? fastProv! : codingProv
  const model = useFast ? fastRoute.model : codingRoute.model
  const strength = useFast ? fastRoute.strength : codingRoute.strength

  if (!prov || !model || (!prov.isLocal && !prov.apiKey.trim())) {
    return { ok: false, enhanced: '', terms: [], error: '请先配置模型与 Key 后再使用术语润色' }
  }

  const res = await callProviderChatWithRetry({
    kind: providerKind(prov.id, prov.baseUrl, prov.kind),
    baseUrl: prov.baseUrl,
    apiKey: prov.apiKey,
    model,
    strength,
    systemPrompt: [
      '你是资深软件工程导师。用户用大白话描述开发/体验问题时，请帮他翻译成精确的计算机/前端/后端专业术语并重写需求，方便 Coding Agent 精准定位代码。',
      '严格只输出单个 JSON 对象：',
      '{"enhanced":"用专业工程术语重写后的清晰指令","terms":[{"colloquial":"用户原大白话","technical":"对应专业术语","note":"一句话解释"}]}',
    ].join('\n'),
    userPrompt: `原始大白话需求：\n${rawText}`,
  })
  if (!res.ok) return { ok: false, enhanced: '', terms: [], error: res.message }
  const cleaned = res.content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim()
  const s = cleaned.indexOf('{')
  const e = cleaned.lastIndexOf('}')
  try {
    const j = JSON.parse(s >= 0 && e > s ? cleaned.slice(s, e + 1) : cleaned) as {
      enhanced?: string
      terms?: { colloquial?: string; technical?: string; note?: string }[]
    }
    if (!j.enhanced) return { ok: false, enhanced: '', terms: [], error: '模型未返回润色结果' }
    return {
      ok: true,
      enhanced: String(j.enhanced),
      terms: Array.isArray(j.terms)
        ? j.terms.slice(0, 5).map((t) => ({
            colloquial: String(t.colloquial ?? ''),
            technical: String(t.technical ?? ''),
            note: String(t.note ?? ''),
          }))
        : [],
    }
  } catch {
    return { ok: false, enhanced: '', terms: [], error: '模型返回格式非 JSON' }
  }
}
