import type { AgentThread, NotificationItem, ProviderErrorCode, RepoItem, Skill, Task, ViewMode, WorkbenchSettings } from '../types/agent'
import type { Runtime } from '../App'

export interface PersistedState {
  version: 1
  view: ViewMode
  taskId: string
  activeRepoId: string
  activeSkillId: string
  threads?: AgentThread[]
  activeThreadId?: string
  taskList?: Task[]
  rt: Record<string, Runtime>
  repos: RepoItem[]
  skillList: Skill[]
  settings: WorkbenchSettings
  notifications: NotificationItem[]
  savedAt: string
}

export interface ProviderModelsResult {
  ok: boolean
  status: number
  latencyMs: number
  models: string[]
  message: string
}

export interface RepoInspectResult {
  ok: boolean
  isDir: boolean
  hasGit: boolean
  hasCommits: boolean
  branch: string
  dirtyCount: number
  gitUserName: string
  gitUserEmail: string
  remoteUrl: string
  tools: string[]
  message: string
}

export interface GitActionResult {
  ok: boolean
  message: string
}

const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export function providerKind(id: string, baseUrl: string, explicit?: string): string {
  if (explicit) return explicit
  if (id === 'p-anthropic' || /anthropic\.com/i.test(baseUrl)) return 'anthropic'
  if (id === 'p-google' || /generativelanguage\.googleapis\.com/i.test(baseUrl)) return 'gemini'
  if (id === 'p-ollama' || /11434/.test(baseUrl)) return 'ollama'
  return 'openai'
}

export async function loadSharedState(): Promise<Partial<PersistedState> | null> {
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      const raw = await invoke<string | null>('load_workbench_state')
      return raw ? (JSON.parse(raw) as Partial<PersistedState>) : null
    } catch {
      return null
    }
  }
  try {
    const res = await fetch('/api/state')
    if (!res.ok) return null
    const data = (await res.json()) as { state: Partial<PersistedState> | null }
    return data.state
  } catch {
    return null
  }
}

export async function saveSharedState(state: PersistedState): Promise<boolean> {
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('save_workbench_state', { payload: JSON.stringify(state, null, 2) })
      return true
    } catch {
      return false
    }
  }
  try {
    const res = await fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: state }),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function clearSharedState(): Promise<void> {
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('save_workbench_state', { payload: '' })
    } catch {
      // ignore
    }
    return
  }
  try {
    await fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: '' }),
    })
  } catch {
    // ignore
  }
}

export async function fetchProviderModelsRemote(kind: string, baseUrl: string, apiKey: string): Promise<ProviderModelsResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<ProviderModelsResult>('fetch_provider_models', { kind, baseUrl, apiKey })
  }
  const res = await fetch('/api/provider/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, baseUrl, apiKey }),
  })
  return (await res.json()) as ProviderModelsResult
}

export async function pickLocalFolder(): Promise<string | null> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string | null>('pick_local_folder')
  }
  const res = await fetch('/api/repo/pick-folder', { method: 'POST' })
  const data = (await res.json()) as { ok: boolean; path: string }
  return data.ok && data.path ? data.path : null
}

export async function inspectLocalRepo(path: string): Promise<RepoInspectResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<RepoInspectResult>('inspect_local_repo', { path })
  }
  const res = await fetch('/api/repo/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  })
  return (await res.json()) as RepoInspectResult
}

export interface ProjectFilesResult {
  ok: boolean
  files: string[]
  gitDiff: string
  message?: string
}

export interface CommandRunResult {
  ok: boolean
  exitCode: number
  stdout: string
  stderr: string
  durationMs: number
}

export interface ChatResult {
  ok: boolean
  status: number
  latencyMs: number
  content: string
  message: string
  errorCode?: ProviderErrorCode
  retryable?: boolean
  retryAfterMs?: number
  usage?: { inputTokens: number; outputTokens: number; estimated?: boolean }
}

export async function scanProjectFiles(path: string): Promise<ProjectFilesResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<ProjectFilesResult>('scan_project_files', { path })
  }
  const res = await fetch('/api/repo/files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  })
  return (await res.json()) as ProjectFilesResult
}

export interface SearchHit {
  file: string
  line: number
  text: string
}

export async function searchProjectText(path: string, terms: string[]): Promise<SearchHit[]> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    const r = await invoke<{ ok: boolean; hits: SearchHit[] }>('search_project_text', { path, terms })
    return r.hits
  }
  const res = await fetch('/api/repo/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, terms }),
  })
  const data = (await res.json()) as { hits?: SearchHit[] }
  return data.hits ?? []
}

export async function readRepoFiles(path: string, files: string[]): Promise<{ file: string; content: string; truncated?: boolean }[]> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    const r = await invoke<{ ok: boolean; items: { file: string; content: string; truncated?: boolean }[] }>('read_repo_files', { path, files })
    return r.items
  }
  const res = await fetch('/api/repo/read-files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, files }),
  })
  const data = (await res.json()) as { items: { file: string; content: string; truncated?: boolean }[] }
  return data.items ?? []
}

export async function runRepoCommand(path: string, command: string): Promise<CommandRunResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<CommandRunResult>('run_repo_command', { path, command })
  }
  const res = await fetch('/api/repo/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, command }),
  })
  return (await res.json()) as CommandRunResult
}

export async function runRepoCommandStream(
  path: string,
  command: string,
  callbacks?: {
    onStart?: (runId: string) => void
    onChunk?: (text: string, stream: 'stdout' | 'stderr') => void
  },
): Promise<CommandRunResult> {
  if (isTauri()) {
    return runRepoCommand(path, command)
  }
  const res = await fetch('/api/repo/run-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, command }),
  })
  const reader = res.body?.getReader()
  if (!reader) return runRepoCommand(path, command)
  const decoder = new TextDecoder()
  let buf = ''
  let finalRes: CommandRunResult = { ok: false, exitCode: 1, stdout: '', stderr: '', durationMs: 0 }
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    const lines = buf.split('\n')
    buf = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const ev = JSON.parse(line) as
          | { type: 'start'; runId: string }
          | { type: 'chunk'; stream: 'stdout' | 'stderr'; text: string }
          | ({ type: 'done' } & CommandRunResult)
        if (ev.type === 'start') callbacks?.onStart?.(ev.runId)
        else if (ev.type === 'chunk') callbacks?.onChunk?.(ev.text, ev.stream)
        else if (ev.type === 'done') finalRes = { ok: ev.ok, exitCode: ev.exitCode, stdout: ev.stdout, stderr: ev.stderr, durationMs: ev.durationMs }
      } catch {
        // ignore partial json line
      }
    }
  }
  return finalRes
}

export async function killRepoCommand(runId: string): Promise<{ ok: boolean; message: string }> {
  if (isTauri() || !runId) return { ok: false, message: '不支持中止' }
  const res = await fetch('/api/repo/run-kill', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId }),
  })
  return (await res.json()) as { ok: boolean; message: string }
}

export async function callProviderChat(params: {
  kind: string
  baseUrl: string
  apiKey: string
  model: string
  strength: string
  systemPrompt: string
  userPrompt?: string
  messages?: { role: 'user' | 'assistant'; content: string; images?: { mimeType?: string; dataUrl?: string }[] }[]
  signal?: AbortSignal
}): Promise<ChatResult> {
  const { signal, userPrompt = '', ...rest } = params
  const payload = { ...rest, userPrompt }
  if (signal?.aborted) {
    return { ok: false, status: 0, latencyMs: 0, content: '', message: '请求已取消' }
  }
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return await new Promise<ChatResult>((resolve, reject) => {
      const onAbort = () => resolve({ ok: false, status: 0, latencyMs: 0, content: '', message: '请求已取消' })
      signal?.addEventListener('abort', onAbort, { once: true })
      invoke<ChatResult>('call_provider_chat', payload).then(
        (res) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(res)
        },
        (err) => {
          signal?.removeEventListener('abort', onAbort)
          reject(err)
        },
      )
    })
  }
  try {
    const res = await fetch('/api/provider/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
    const raw = await res.text()
    try {
      return JSON.parse(raw) as ChatResult
    } catch {
      return {
        ok: false,
        status: res.status || 502,
        latencyMs: 0,
        content: '',
        message: `上游或本地代理返回非 JSON 响应 (HTTP ${res.status}): ${raw.slice(0, 180)}`,
        retryable: res.status >= 500 || res.status === 429,
      }
    }
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      return { ok: false, status: 0, latencyMs: 0, content: '', message: '请求已取消' }
    }
    throw e
  }
}

export interface WebFetchResult {
  ok: boolean
  status: number
  title: string
  content: string
  message: string
}

export async function fetchUrlContent(url: string): Promise<WebFetchResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<WebFetchResult>('fetch_url_content', { url })
  }
  const res = await fetch('/api/web/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
  return (await res.json()) as WebFetchResult
}

export interface WebSearchResultItem {
  title: string
  url: string
  snippet: string
}

export interface WebSearchResult {
  ok: boolean
  engine: string
  results: WebSearchResultItem[]
  message?: string
}

export async function searchWebContent(query: string, limit = 6): Promise<WebSearchResult> {
  const res = await fetch('/api/web-search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, limit }),
  })
  return (await res.json()) as WebSearchResult
}

export interface WorktreeVerifyResult {
  ok: boolean
  isolated: boolean
  exitCode: number
  stdout: string
  stderr: string
  durationMs: number
  message: string
}

export interface CommitResult {
  ok: boolean
  hash: string
  message: string
}

export async function sandboxWorktreeVerify(
  path: string,
  command: string,
  patches: { file: string; content: string }[],
): Promise<WorktreeVerifyResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<WorktreeVerifyResult>('sandbox_worktree_verify', { path, command, patches })
  }
  const res = await fetch('/api/repo/worktree-verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, command, patches }),
  })
  return (await res.json()) as WorktreeVerifyResult
}

export async function openInIde(path: string, file: string, line: number, ide: string): Promise<GitActionResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<GitActionResult>('open_in_ide', { path, file, line, ide })
  }
  const res = await fetch('/api/repo/open-ide', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, file, line, ide }),
  })
  return (await res.json()) as GitActionResult
}

export async function gitCommitFiles(path: string, files: string[], message: string, stageAll = false): Promise<CommitResult> {
  if (isTauri() && !stageAll) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<CommitResult>('git_commit_files', { path, files, message })
  }
  const res = await fetch('/api/repo/commit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, files, message, stageAll }),
  })
  return (await res.json()) as CommitResult
}

export interface GitBranchEntry {
  name: string
  isCurrent: boolean
  isRemote: boolean
  upstream: string
  track: string
  lastCommit: string
}

export interface GitBranchesResult {
  ok: boolean
  hasGit: boolean
  current: string
  branches: GitBranchEntry[]
  config?: {
    remoteUrl: string
    userName: string
    userEmail: string
  }
  message?: string
}

export async function fetchGitBranches(path: string): Promise<GitBranchesResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<GitBranchesResult>('git_branches', { path })
  }
  const res = await fetch('/api/repo/git-branches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  })
  return (await res.json()) as GitBranchesResult
}

export async function runGitBranchAction(payload: {
  path: string
  action: 'checkout' | 'create' | 'rename' | 'delete' | 'fetch' | 'pull' | 'push' | 'merge-main' | 'set-config'
  branch?: string
  newName?: string
  force?: boolean
  remoteUrl?: string
  userName?: string
  userEmail?: string
}): Promise<{ ok: boolean; current: string; message: string; output?: string }> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<{ ok: boolean; current: string; message: string; output?: string }>('git_branch_action', {
      path: payload.path,
      action: payload.action,
      branch: payload.branch,
      newName: payload.newName,
      force: payload.force,
      remoteUrl: payload.remoteUrl,
      userName: payload.userName,
      userEmail: payload.userEmail,
    })
  }
  const res = await fetch('/api/repo/git-branch-action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return (await res.json()) as { ok: boolean; current: string; message: string; output?: string }
}

export interface GitStatusDetailResult {
  ok: boolean
  hasGit: boolean
  branch: string
  staged: { status: string; file: string }[]
  unstaged: { status: string; file: string }[]
  untracked: string[]
  message?: string
}

export interface GitLogEntry {
  hash: string
  shortHash: string
  author: string
  date: string
  subject: string
}

export async function fetchGitStatusDetail(path: string): Promise<GitStatusDetailResult> {
  const res = await fetch('/api/repo/git-status-detail', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  })
  return (await res.json()) as GitStatusDetailResult
}

export async function fetchGitFileDiff(path: string, file: string, opts?: { staged?: boolean; untracked?: boolean }): Promise<{ ok: boolean; diff: string }> {
  const res = await fetch('/api/repo/git-file-diff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, file, staged: opts?.staged, untracked: opts?.untracked }),
  })
  return (await res.json()) as { ok: boolean; diff: string }
}

export async function runGitStageAction(path: string, action: 'stage' | 'unstage', file: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/repo/git-stage-action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, action, file }),
  })
  return (await res.json()) as { ok: boolean; message: string }
}

export async function fetchGitLog(path: string, limit = 25): Promise<{ ok: boolean; commits: GitLogEntry[] }> {
  const res = await fetch('/api/repo/git-log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, limit }),
  })
  return (await res.json()) as { ok: boolean; commits: GitLogEntry[] }
}

export async function fetchGitCommitDetail(path: string, hash: string): Promise<{ ok: boolean; files: { status: string; file: string }[]; diff: string }> {
  const res = await fetch('/api/repo/git-commit-detail', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, hash }),
  })
  return (await res.json()) as { ok: boolean; files: { status: string; file: string }[]; diff: string }
}

export async function manageGitSnapshot(payload: {
  path: string
  action: 'create' | 'restore'
  ref?: string
}): Promise<{ ok: boolean; ref: string; message: string }> {
  const res = await fetch('/api/repo/git-snapshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return (await res.json()) as { ok: boolean; ref: string; message: string }
}

export async function inspectRepoGit(path: string, mode: 'status' | 'diff'): Promise<{ ok: boolean; output: string }> {
  const res = await fetch('/api/repo/git-inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, mode }),
  })
  return (await res.json()) as { ok: boolean; output: string }
}

export interface ControlledBrowserResult {
  ok: boolean
  url: string
  title: string
  textPreview: string
  consoleErrors: string[]
  failedRequests: string[]
  screenshotDataUrl: string
  message?: string
}

const occludeSources = new Set<string>()

export function setBrowserOccluded(source: string, occluded: boolean) {
  if (occluded) occludeSources.add(source)
  else occludeSources.delete(source)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('starark:browser-occlude', { detail: { hidden: occludeSources.size > 0 } }))
  }
}

export async function syncEmbeddedBrowser(payload: {
  tabId?: string
  url?: string
  x: number
  y: number
  width: number
  height: number
  visible: boolean
}): Promise<GitActionResult> {
  if (!isTauri()) return { ok: false, message: '仅桌面端支持内嵌原生 WebView' }
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return await invoke<GitActionResult>('sync_embedded_browser', payload)
  } catch (e) {
    return {
      ok: false,
      message: `桌面端原生内核尚未加载（请重启 npm run tauri dev）：${e instanceof Error ? e.message : String(e)}`,
    }
  }
}

export async function controlEmbeddedBrowser(action: 'back' | 'forward' | 'reload', tabId?: string): Promise<GitActionResult> {
  if (!isTauri()) return { ok: false, message: '仅桌面端支持内嵌原生 WebView' }
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return await invoke<GitActionResult>('control_embedded_browser', { action, tabId })
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
}

export async function closeEmbeddedBrowserTab(tabId: string): Promise<void> {
  if (!isTauri()) return
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('close_embedded_browser_tab', { tabId })
  } catch { /* ignore */ }
}

export async function execEmbeddedBrowserStep(payload: {
  action: string
  url?: string
  selector?: string
  text?: string
  value?: string
  key?: string
  deltaY?: number
}): Promise<GitActionResult> {
  if (!isTauri()) return { ok: false, message: '仅桌面端支持内嵌原生 WebView' }
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return await invoke<GitActionResult>('exec_embedded_browser_step', {
      action: payload.action,
      url: payload.url,
      selector: payload.selector,
      text: payload.text,
      value: payload.value,
      key: payload.key,
      deltaY: payload.deltaY,
    })
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
}

export async function openNativeBrowserWindow(url: string): Promise<GitActionResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<GitActionResult>('open_native_browser_window', { url })
  }
  window.open(url, '_blank', 'noopener,noreferrer')
  return { ok: true, message: '已在新标签页打开' }
}

export interface BrowserRect {
  left: number
  top: number
  width: number
  height: number
}

export interface BrowserCursor {
  x: number
  y: number
  action: string
}

export interface InteractiveElementItem {
  index: number
  tag: string
  text: string
  selector: string
  href?: string
  type?: string
}

export interface LiveStepHistoryItem {
  stepIndex: number
  label: string
  url: string
  title: string
  status: 'running' | 'ok' | 'error'
  screenshotDataUrl: string
  cursor?: BrowserCursor
  highlightRect?: BrowserRect
  timestamp: number
}

export interface LiveBrowserStepState {
  active: boolean
  url: string
  title: string
  stepIndex: number
  totalSteps: number
  stepLabel: string
  status: 'running' | 'ok' | 'error'
  screenshotDataUrl: string
  consoleErrors: string[]
  failedRequests: string[]
  cursor?: BrowserCursor
  highlightRect?: BrowserRect
  viewportWidth?: number
  viewportHeight?: number
  history?: LiveStepHistoryItem[]
  message?: string
}

let latestLiveBrowserState: LiveBrowserStepState | null = null
let latestBrowserOpenUrl = ''

export function getLatestLiveBrowserState(): LiveBrowserStepState | null {
  return latestLiveBrowserState
}

export function getLatestBrowserOpenUrl(): string {
  return latestBrowserOpenUrl
}

export function emitLiveBrowserState(state: LiveBrowserStepState) {
  latestLiveBrowserState = state
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('starark:browser-live-step', { detail: state }))
  }
}

export function emitBrowserAutoOpen(url: string) {
  if (url) latestBrowserOpenUrl = url
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('starark:browser-open', { detail: { url } }))
  }
}

export async function getEmbeddedBrowserUrl(tabId?: string): Promise<string> {
  if (!isTauri()) return ''
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return await invoke<string>('get_embedded_browser_url', { tabId })
  } catch {
    return ''
  }
}

export async function getEmbeddedBrowserMeta(tabId?: string): Promise<{ url: string; title: string }> {
  if (!isTauri()) return { url: '', title: '' }
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return await invoke<{ url: string; title: string }>('get_embedded_browser_meta', { tabId })
  } catch {
    return { url: '', title: '' }
  }
}

export interface LiveBrowserActionResult {
  ok: boolean
  url: string
  title: string
  textPreview?: string
  consoleErrors?: string[]
  failedRequests?: string[]
  screenshotDataUrl: string
  cursor?: BrowserCursor
  highlightRect?: BrowserRect
  viewportWidth?: number
  viewportHeight?: number
  interactiveElements?: InteractiveElementItem[]
  message?: string
}

export async function liveBrowserAction(payload: {
  sessionId?: string
  action: 'open' | 'click' | 'hover' | 'scroll' | 'type' | 'select' | 'press_key' | 'wait' | 'back' | 'refresh' | 'close'
  url?: string
  x?: number
  y?: number
  deltaY?: number
  text?: string
  selector?: string
  value?: string
  key?: string
  ms?: number
  submit?: boolean
}): Promise<LiveBrowserActionResult> {
  const res = await fetch('/api/browser/live', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return (await res.json()) as LiveBrowserActionResult
}

export async function runControlledBrowserSession(payload: {
  url: string
  steps?: { type: 'click' | 'type' | 'wait'; selector?: string; text?: string; ms?: number }[]
}): Promise<ControlledBrowserResult> {
  const res = await fetch('/api/browser/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return (await res.json()) as ControlledBrowserResult
}

export async function inspectBrowserPage(url: string): Promise<{ ok: boolean; status: number; title: string; textPreview: string; message?: string }> {
  const res = await fetch('/api/browser/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
  return (await res.json()) as { ok: boolean; status: number; title: string; textPreview: string; message?: string }
}

export interface GitSshInspectResult {
  ok: boolean
  hasKey: boolean
  keyType: string
  keyPath: string
  publicKey: string
  ghInstalled: boolean
  ghAuthed: boolean
  ghUser: string
}

export async function inspectGitSshAndGh(): Promise<GitSshInspectResult> {
  const res = await fetch('/api/repo/git-ssh-inspect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  return (await res.json()) as GitSshInspectResult
}

export async function generateSshKey(email: string): Promise<{ ok: boolean; keyPath: string; publicKey: string; message: string }> {
  const res = await fetch('/api/repo/git-ssh-keygen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  return (await res.json()) as { ok: boolean; keyPath: string; publicKey: string; message: string }
}

export async function createOrBindRemoteRepo(payload: {
  path: string
  repoName?: string
  visibility?: 'private' | 'public'
  remoteUrl?: string
}): Promise<{ ok: boolean; remoteUrl: string; message: string }> {
  const res = await fetch('/api/repo/git-remote-create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return (await res.json()) as { ok: boolean; remoteUrl: string; message: string }
}

export async function pollRepoWatch(path: string, active: boolean): Promise<{ ok: boolean; watching: boolean; changed: string[] }> {
  if (isTauri()) return { ok: true, watching: active, changed: [] }
  const res = await fetch('/api/repo/watch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, active }),
  })
  return (await res.json()) as { ok: boolean; watching: boolean; changed: string[] }
}

export interface TaskWorktreeResult {
  ok: boolean
  isolated: boolean
  worktreePath: string
  message: string
}

export async function prepareTaskWorktree(path: string, threadId: string): Promise<TaskWorktreeResult> {
  if (isTauri()) {
    return { ok: false, isolated: false, worktreePath: '', message: 'Tauri 桌面端将使用文件基线冲突校验隔离' }
  }
  const res = await fetch('/api/repo/task-worktree/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, threadId }),
  })
  return (await res.json()) as TaskWorktreeResult
}

export async function cleanupTaskWorktree(path: string, worktreePath: string): Promise<GitActionResult> {
  if (isTauri() || !worktreePath) return { ok: true, message: '无需清理' }
  const res = await fetch('/api/repo/task-worktree/cleanup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, worktreePath }),
  })
  return (await res.json()) as GitActionResult
}

export interface MergePreviewItem {
  file: string
  status: 'unchanged' | 'clean_merged' | 'conflict'
  mergedContent: string
  diskContent: string
}

export async function previewThreeWayMerge(
  path: string,
  files: { file: string; originalContent: string; patchedContent: string; isNew?: boolean }[],
): Promise<{ ok: boolean; results: MergePreviewItem[] }> {
  if (isTauri()) {
    return {
      ok: true,
      results: files.map((f) => ({ file: f.file, status: 'conflict', mergedContent: '', diskContent: '' })),
    }
  }
  const res = await fetch('/api/repo/merge-preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, files }),
  })
  return (await res.json()) as { ok: boolean; results: MergePreviewItem[] }
}

export async function writeRepoFile(path: string, file: string, content: string): Promise<GitActionResult> {
  if (isTauri()) {
    return applyFilePatches(path, `direct-${Date.now()}`, [{ file, content }], { force: true })
  }
  const res = await fetch('/api/repo/write-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, file, content }),
  })
  return (await res.json()) as GitActionResult
}

export async function applyFilePatches(
  path: string,
  taskId: string,
  patches: { file: string; content: string }[],
  options?: {
    expectedOriginals?: { file: string; expectedContent: string; isNew?: boolean }[]
    force?: boolean
  },
): Promise<GitActionResult & { conflictFiles?: string[] }> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<GitActionResult>('apply_file_patches', { path, taskId, patches })
  }
  const res = await fetch('/api/repo/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path,
      taskId,
      patches,
      expectedOriginals: options?.expectedOriginals ?? [],
      force: Boolean(options?.force),
    }),
  })
  return (await res.json()) as GitActionResult & { conflictFiles?: string[] }
}

export async function rollbackFilePatches(taskId: string): Promise<GitActionResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<GitActionResult>('rollback_file_patches', { taskId })
  }
  const res = await fetch('/api/repo/rollback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId }),
  })
  return (await res.json()) as GitActionResult
}

export async function setupLocalGit(
  path: string,
  branch: string,
  userName: string,
  userEmail: string,
  createInitialCommit: boolean,
): Promise<GitActionResult> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<GitActionResult>('setup_local_git', { path, branch, userName, userEmail, createInitialCommit })
  }
  const res = await fetch('/api/repo/setup-git', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, branch, userName, userEmail, createInitialCommit }),
  })
  return (await res.json()) as GitActionResult
}

export async function readClipboardText(): Promise<string> {
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      return await invoke<string>('read_clipboard_text')
    } catch {
      return ''
    }
  }
  try {
    return (await navigator.clipboard?.readText?.()) ?? ''
  } catch {
    return ''
  }
}
