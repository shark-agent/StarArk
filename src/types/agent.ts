export type AgentStatus = 'running' | 'waiting' | 'idle'
export type StepState = 'done' | 'running' | 'pending' | 'todo'
export type Phase = 'awaiting' | 'executed'
export type AuditKind = 'auto' | 'sandbox' | 'human' | 'verify' | 'rollback'
export type ViewMode = 'chat' | 'home' | 'task' | 'skill' | 'settings'
export type SecurityLevel = 'L1' | 'L2' | 'L3'
export type WriteMode = 'patch' | 'smart' | 'auto'

export interface ToolTraceItem {
  id: string
  tool: 'list_files' | 'search_text' | 'read_files' | 'edit_file' | 'create_file' | 'run_command' | 'sandbox_verify' | 'fetch_url' | 'ask_alignment' | 'sub_agent'
  label: string
  detail: string
  status: 'running' | 'ok' | 'error'
  durationMs?: number
  worker?: {
    state: 'queued' | 'running' | 'completed' | 'failed' | 'retrying' | 'cancelled'
    progress: number
    attempt: number
    startedAt?: number
    summary?: string
    error?: string
    scope: string[]
  }
}

export interface PendingAlignment {
  restatedGoal: string
  question: string
  options: string[]
  todos?: { id: string; text: string; checked: boolean }[]
  convMessages: { role: 'user' | 'assistant'; content: string }[]
  skillId?: string
  traces: ToolTraceItem[]
}

export interface EvidenceRecord {
  command: string
  ok: boolean
  exitCode: number
  durationMs: number
  snippet: string
}

export interface PendingCommandApproval {
  command: string
  reason: string
  convMessages: { role: 'user' | 'assistant'; content: string }[]
  priorTurnsCount: number
  skillId?: string
  traces: ToolTraceItem[]
  pendingAction?: Record<string, unknown>
}

export type ProviderErrorCode =
  | 'rate_limit'
  | 'quota_exceeded'
  | 'auth_failed'
  | 'model_not_found'
  | 'context_overflow'
  | 'server_overloaded'
  | 'timeout'
  | 'network'
  | 'bad_request'
  | 'unknown'

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  calls: number
  /** true when any call lacked provider-reported usage and was estimated locally */
  estimated?: boolean
}

export interface ImageAttachment {
  id: string
  name: string
  mimeType: string
  dataUrl: string
}

export interface ChatTurn {
  id: string
  usage?: TokenUsage
  role: 'user' | 'assistant'
  content: string
  time: string
  mentionedFiles?: string[]
  images?: ImageAttachment[]
  skillName?: string
  traces?: ToolTraceItem[]
  editedFiles?: string[]
  evidence?: EvidenceRecord[]
  unverifiedEdits?: boolean
  intentMode?: 'qa' | 'readonly' | 'coding'
  error?: string
  errorCode?: ProviderErrorCode
}

export interface ActiveRunCheckpoint {
  convMessages: { role: 'user' | 'assistant'; content: string }[]
  traces: ToolTraceItem[]
  skillId?: string
  editedThisTurn: boolean
  verifiedAfterLastEdit: boolean
  evidence: EvidenceRecord[]
  resumeCount: number
  updatedAt: string
}

export interface AgentThread {
  id: string
  title: string
  repoPath: string
  repoName: string
  branch: string
  updatedAt: string
  writeMode: WriteMode
  alignFirst?: boolean
  messages: ChatTurn[]
  files: DiffFile[]
  fileEdits: FileEditPayload[]
  applied: boolean
  verified: boolean
  sandbox: 'idle' | 'running' | 'passed'
  selectedFiles?: string[]
  appliedFiles?: string[]
  committedHash?: string
  skillId?: string
  approvedCommands?: string[]
  inspectorDismissed?: boolean
  reviewOpen?: boolean
  reviewTab?: 'files' | 'review' | 'git' | 'browser'
  activeTodos?: { id: string; text: string; done: boolean }[]
  snapshotRef?: { ref: string; time: string }
  archived?: boolean
  pinned?: boolean
  worktreeIsolated?: boolean
  worktreePath?: string
  multiAgent?: boolean
  usageTotal?: TokenUsage
  pendingCommand?: PendingCommandApproval
  pendingAlignment?: PendingAlignment
  activeRunCheckpoint?: ActiveRunCheckpoint
  error?: string
}

export interface Agent {
  id: string
  name: string
  desc: string
  status: AgentStatus
  lastActive: string
  taskId: string
  repo: string
}

export interface PipelineStep {
  key: string
  label: string
  agent: string
  agentNo: string
  detail: string
  duration?: string
}

export interface DiffLine {
  type: 'add' | 'del' | 'ctx'
  text: string
}

export interface DiffFile {
  file: string
  badge: string
  startLine: number
  lines: DiffLine[]
}

export interface ApprovalData {
  risk: string
  metricLabel: string
  before: string
  after: string
  testBadge: string
  tscBadge: string
  conclusion: string
  checklist: { id: string; text: string; checked: boolean }[]
}

export interface AuditLog {
  id: string
  time: string
  kind: AuditKind
  title: string
  desc: string
  actor: string
}

export interface FileEditPayload {
  file: string
  originalContent: string
  patchedContent: string
  isNew?: boolean
}

export interface TaskVariant {
  id: string
  label: string
  model: string
  summary: string
  files: DiffFile[]
  fileEdits: FileEditPayload[]
}

export interface Task {
  id: string
  no: string
  repo: string
  repoPath: string
  branch: string
  crumb: string
  tag: string
  title: string
  agentId: string
  trigger: string
  executor: string
  steps: PipelineStep[]
  files: DiffFile[]
  fileEdits: FileEditPayload[]
  variants?: TaskVariant[]
  activeVariantIdx?: number
  instruction?: string
  appliedSkillId?: string
  approval: ApprovalData
  audit: AuditLog[]
  skillName: string
}

export interface SkillRun {
  id: string
  taskNo: string
  title: string
  status: 'passed' | 'failed'
  duration: string
  time: string
}

export type AgentKindId = 'feature' | 'ci' | 'pr' | 'deps'

export interface Skill {
  id: string
  name: string
  desc: string
  icon: 'ci' | 'shield' | 'zap' | 'pkg'
  builtin?: boolean
  enabled: boolean
  agentId: AgentKindId
  promptTemplate: string
  constraints: string
  sandboxCmd: string
  maxFiles: number
  keepAssertions: boolean
  debate?: boolean
  runCount: number
  lastRun: string
  runs: SkillRun[]
}

export interface RepoItem {
  id: string
  name: string
  path: string
  branch: string
  status: string
  hasGit?: boolean
  hasCommits?: boolean
  mode?: 'git' | 'folder'
}

export interface NotificationItem {
  id: string
  time: string
  repo: string
  title: string
  desc: string
  kind: 'alert' | 'success' | 'info'
  unread: boolean
  taskId?: string
  fixPrompt?: string
  repoPath?: string
}

export type ModelStrength = 'low' | 'medium' | 'high' | 'max'

export interface StageRoute {
  providerId: string
  model: string
  strength: ModelStrength
}

export type ProviderKind = 'openai' | 'anthropic' | 'gemini' | 'ollama'

export interface ModelProvider {
  id: string
  name: string
  vendor: string
  kind?: ProviderKind
  enabled: boolean
  baseUrl: string
  apiKey: string
  models: string[]
  priceInPerM?: number
  priceOutPerM?: number
  priceCurrency?: '¥' | '$'
  fetchedModels?: string[]
  isLocal?: boolean
}

export type AppLocale = 'zh-CN' | 'en-US' | 'system'

export interface WorkbenchSettings {
  providers: ModelProvider[]
  routes: {
    fast: StageRoute
    coding: StageRoute
    review: StageRoute
  }
  fallbackRoute?: StageRoute
  mergeRoute?: StageRoute
  localFallback: boolean
  ide: 'Cursor' | 'VS Code' | 'Zed'
  sandboxMode: 'git worktree' | 'Docker 容器' | '本地隔离目录'
  defaultTestCmd: string
  requireEvidence?: boolean
  autoEnhancePrompt?: boolean
  collaboration?: {
    enabled: boolean
    concurrency: number
    shardSize: number
    timeoutMs: number
    maxRetries: number
  }
  securityLevel: SecurityLevel
  protectedPaths: string[]
  autoStart: boolean
  minimizeToTray: boolean
  nativeNotify: boolean
  fontSize: '12px' | '13px' | '14px'
  theme?: 'light' | 'dark' | 'system'
  locale?: AppLocale
  shortcuts?: Record<string, string>
}
