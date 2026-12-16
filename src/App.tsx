import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  baseSkills,
  defaultSettings,
  initialNotifications,
  mergeWithBaseSkills,
  normalizeSkill,
  repos as initRepos,
} from './data/mockTasks'
import type {
  AgentKindId,
  AgentThread,
  AuditKind,
  AuditLog,
  ChatTurn,
  DiffFile,
  FileEditPayload,
  ImageAttachment,
  NotificationItem,
  Phase,
  RepoItem,
  SecurityLevel,
  Skill,
  ToolTraceItem,
  ViewMode,
  WorkbenchSettings,
  WriteMode,
} from './types/agent'
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronUp,
  Command,
  Copy,
  ExternalLink,
  Eye,
  FileCode2,
  FolderOpen,
  MessageSquarePlus,
  PanelRightOpen,
  Pencil,
  Pin,
  PinOff,
  Play,
  Quote,
  Scissors,
  Search,
  Settings,
  Share2,
  Trash2,
  X,
} from 'lucide-react'
import {
  applyFilePatches,
  cleanupTaskWorktree,
  clearSharedState,
  gitCommitFiles,
  killRepoCommand,
  loadSharedState,
  manageGitSnapshot,
  openInIde,
  pollRepoWatch,
  previewThreeWayMerge,
  providerKind,
  readClipboardText,
  rollbackFilePatches,
  runRepoCommand,
  sandboxWorktreeVerify,
  saveSharedState,
  setBrowserOccluded,
} from './utils/desktopApi'
import { runAutonomousAgentTurn, type AgentLoopParams } from './utils/agentLoop'
import { buildHandoverPrompt, compactThreadMessages, formatTokenCount, mergeTokenUsage } from './utils/contextManager'
import { computeLineDiff } from './utils/diff'
import { callProviderChatWithRetry } from './utils/providerErrors'
import { copyTextToClipboard } from './utils/threadShare'
import { formatShortcutLabel, getShortcutBinding, matchesShortcut } from './utils/shortcuts'
import TopBar from './components/TopBar'
import ThreadSidebar from './components/ThreadSidebar'
import ChatThreadView from './components/ChatThreadView'
import ChangesInspector from './components/ChangesInspector'
import SkillView from './components/SkillView'
import SettingsView from './components/SettingsView'
import OnboardingModal from './components/OnboardingModal'
import NotificationsDrawer from './components/NotificationsDrawer'
import ErrorBoundary from './components/ErrorBoundary'
import ContextMenu, { type ContextMenuItem } from './components/ContextMenu'
import ShareThreadModal from './components/ShareThreadModal'
import { AboutModal } from './components/AboutModal'
import { ShortcutsModal } from './components/ShortcutsModal'
import { GlobalSearchModal } from './components/GlobalSearchModal'
import { I18nProvider, translate, type I18nKey } from './i18n'

const openReviewInspectorDefault = false

export type SandboxState = 'idle' | 'running' | 'passed'
export interface Note { id: string; q: string; a: string }
export interface RunningJob {
  id: string
  agentId: string
  agentName: string
  repoName: string
  instruction: string
  progress: string
  startedAt: string
}

export interface Runtime {
  phase: Phase
  sandbox: SandboxState
  verified: boolean
  checks: Record<string, boolean>
  selectedFiles?: string[]
  appliedFiles?: string[]
  audit: AuditLog[]
  saved: boolean
  notes: Note[]
  error?: string
  committedHash?: string
}

const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false })
let seq = 0
const uid = () => `th${Date.now()}-${seq++}`

function makeBlankThread(repo?: RepoItem): AgentThread {
  return {
    id: uid(),
    title: '新对话',
    repoPath: repo?.path ?? '',
    repoName: repo?.name ?? '',
    branch: repo?.branch ?? '',
    updatedAt: now(),
    writeMode: 'patch',
    worktreeIsolated: true,
    messages: [],
    files: [],
    fileEdits: [],
    applied: false,
    verified: false,
    sandbox: 'idle',
  }
}

export default function App() {
  const [hydrated, setHydrated] = useState(false)
  const [view, setView] = useState<ViewMode>('chat')
  const [threads, setThreads] = useState<AgentThread[]>(() => [makeBlankThread()])
  const [activeThreadId, setActiveThreadId] = useState<string>('')
  const [repos, setRepos] = useState<RepoItem[]>(initRepos)
  const [activeRepoId, setActiveRepoId] = useState<string>('')
  const [skillList, setSkillList] = useState<Skill[]>(baseSkills)
  const [activeSkillId, setActiveSkillId] = useState<string>(baseSkills[0]?.id ?? '')
  const [settings, setSettings] = useState<WorkbenchSettings>(defaultSettings)
  const [notifications, setNotifications] = useState<NotificationItem[]>(initialNotifications)
  const [savedAt, setSavedAt] = useState<string>('')

  const [paletteOpen, setPaletteOpen] = useState(false)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [notifyOpen, setNotifyOpen] = useState(false)
  const [watchActive, setWatchActive] = useState(false)
  const [chatFindOpen, setChatFindOpen] = useState(false)
  const [chatFindQuery, setChatFindQuery] = useState('')
  const [chatFindIdx, setChatFindIdx] = useState(0)
  const chatFindInputRef = useRef<HTMLInputElement | null>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [shareThreadId, setShareThreadId] = useState<string | null>(null)
  const [renameModal, setRenameModal] = useState<{ id: string; title: string } | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  const [uiFault, setUiFault] = useState<string | null>(null)
  const [quoteSeed, setQuoteSeed] = useState<{ id: number; text: string } | undefined>(undefined)
  const [handoverSeed, setHandoverSeed] = useState<{ id: number; threadId: string; text: string } | undefined>(undefined)
  const [mentionSeed, setMentionSeed] = useState<{ id: number; file: string } | undefined>(undefined)
  const [conflictFiles, setConflictFiles] = useState<string[]>([])
  const [mergingConflict, setMergingConflict] = useState(false)
  const [prefillSkillId, setPrefillSkillId] = useState('')
  const [ideNotice, setIdeNotice] = useState<{ ok: boolean; msg: string } | null>(null)
  const tr = useCallback((k: I18nKey, vars?: Record<string, string | number>) => translate(settings.locale, k, vars), [settings.locale])
  const [aboutOpen, setAboutOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  const [runningCmdMap, setRunningCmdMap] = useState<Record<string, { runId?: string; command: string; output: string; running: boolean } | null>>({})

  const [runningMap, setRunningMap] = useState<Record<string, ToolTraceItem[]>>({})
  const abortMap = useRef<Map<string, AbortController>>(new Map())
  const openedInspectorInRunRef = useRef<Set<string>>(new Set())
  const lastContextMenuAtRef = useRef(0)
  const pendingResumeRef = useRef<{ thread: AgentThread; repos: RepoItem[]; settings: WorkbenchSettings; skills: Skill[] } | null>(null)
  const persistSnapshotRef = useRef<{
    view: ViewMode
    activeRepoId: string
    activeSkillId: string
    threads: AgentThread[]
    activeThreadId: string
    repos: RepoItem[]
    skillList: Skill[]
    settings: WorkbenchSettings
    notifications: NotificationItem[]
  }>({ view, activeRepoId, activeSkillId, threads, activeThreadId, repos, skillList, settings, notifications })
  persistSnapshotRef.current = { view, activeRepoId, activeSkillId, threads, activeThreadId, repos, skillList, settings, notifications }

  useEffect(() => () => {
    abortMap.current.forEach((c) => c.abort())
  }, [])

  useEffect(() => {
    const mode = settings.theme ?? 'light'
    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
    const applyTheme = () => {
      const dark = mode === 'dark' || (mode === 'system' && Boolean(mq?.matches))
      document.documentElement.classList.toggle('dark', dark)
    }
    applyTheme()
    if (mode === 'system' && mq) {
      mq.addEventListener('change', applyTheme)
      return () => mq.removeEventListener('change', applyTheme)
    }
    return undefined
  }, [settings.theme])

  useEffect(() => {
    void loadSharedState()
      .then((disk) => {
        if (!disk) {
          const blank = makeBlankThread()
          setThreads([blank])
          setActiveThreadId(blank.id)
          return
        }
        const loadedRepos = Array.isArray(disk.repos) ? disk.repos : initRepos
        setRepos(loadedRepos)
        const loadedRepoId = typeof disk.activeRepoId === 'string' ? disk.activeRepoId : loadedRepos[0]?.id ?? ''
        setActiveRepoId(loadedRepoId)
        const activeR = loadedRepos.find((r) => r.id === loadedRepoId) ?? loadedRepos[0]

        const mergedSkills = disk.skillList?.length ? mergeWithBaseSkills(disk.skillList.map(normalizeSkill)) : skillList
        if (disk.skillList?.length) setSkillList(mergedSkills)
        if (disk.activeSkillId) setActiveSkillId(disk.activeSkillId)
        let mergedSettings = settings
        if (disk.settings) {
          const ds = disk.settings
          mergedSettings = {
            ...settings,
            ...ds,
            routes: { ...settings.routes, ...(ds.routes ?? {}) },
            providers: ds.providers?.length ? ds.providers : settings.providers,
          }
          setSettings(mergedSettings)
        }

        if (Array.isArray(disk.threads) && disk.threads.length > 0) {
          const loadedThreads = disk.threads.map((t) => ({
            ...t,
            worktreeIsolated: t.worktreeIsolated ?? true,
            reviewOpen:
              t.reviewOpen !== undefined
                ? t.reviewOpen
                : Boolean(openReviewInspectorDefault && t.files.length > 0 && !t.applied && !t.inspectorDismissed),
          }))
          setThreads(loadedThreads)
          const targetId = disk.activeThreadId && loadedThreads.some((t) => t.id === disk.activeThreadId)
            ? disk.activeThreadId
            : loadedThreads[0].id
          setActiveThreadId(targetId)
          const interrupted = loadedThreads.find((t) => t.activeRunCheckpoint && t.activeRunCheckpoint.resumeCount < 2)
          if (interrupted) {
            pendingResumeRef.current = { thread: interrupted, repos: loadedRepos, settings: mergedSettings, skills: mergedSkills }
          }
        } else {
          // Migrate legacy taskList records into historical AgentThreads cleanly alongside a fresh blank thread
          const migrated: AgentThread[] = Array.isArray(disk.taskList)
            ? disk.taskList.map((t) => {
                const tr = disk.rt?.[t.id]
                const isApplied = tr?.phase === 'executed'
                return {
                  id: t.id,
                  title: `${t.no} ${t.title}`,
                  repoPath: t.repoPath,
                  repoName: t.repo,
                  branch: t.branch,
                  updatedAt: tr?.audit?.[tr.audit.length - 1]?.time ?? now(),
                  writeMode: 'patch' as WriteMode,
                  worktreeIsolated: true,
                  messages: [
                    {
                      id: `${t.id}-u`,
                      role: 'user',
                      content: t.instruction || t.trigger || t.title,
                      time: tr?.audit?.[0]?.time ?? '',
                    },
                    {
                      id: `${t.id}-a`,
                      role: 'assistant',
                      content: t.approval.conclusion,
                      time: tr?.audit?.[tr.audit.length - 1]?.time ?? '',
                      editedFiles: t.files.map((f) => f.file),
                    },
                  ],
                  files: t.files,
                  fileEdits: t.fileEdits,
                  applied: isApplied,
                  verified: Boolean(tr?.verified),
                  sandbox: tr?.sandbox ?? 'idle',
                  selectedFiles: tr?.selectedFiles,
                  appliedFiles: tr?.appliedFiles,
                  committedHash: tr?.committedHash,
                  error: tr?.error,
                }
              })
            : []
          const fresh = makeBlankThread(activeR)
          setThreads([fresh, ...migrated])
          setActiveThreadId(fresh.id)
        }

        if (disk.view === 'skill' || disk.view === 'settings') {
          setView(disk.view)
        } else {
          setView('chat')
        }

        if (Array.isArray(disk.notifications)) {
          setNotifications(disk.notifications.slice(0, 20))
        }
        if (disk.savedAt) setSavedAt(disk.savedAt)
      })
      .finally(() => setHydrated(true))
  }, [])

  const persistNow = useCallback(() => {
    const t = now()
    void saveSharedState({
      version: 1,
      view,
      taskId: '',
      activeRepoId,
      activeSkillId,
      threads,
      activeThreadId,
      rt: {},
      repos,
      skillList,
      settings,
      notifications,
      savedAt: t,
    }).then((ok) => {
      if (ok) setSavedAt(t)
    })
    return true
  }, [view, activeRepoId, activeSkillId, threads, activeThreadId, repos, skillList, settings, notifications])

  useEffect(() => {
    if (!hydrated) return
    persistNow()
  }, [hydrated, persistNow])

  const activeRepo = repos.find((r) => r.id === activeRepoId) ?? repos[0]
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? threads[0]
  const inspectorOpen = Boolean(activeThread?.reviewOpen)
  const inspectorTab: 'files' | 'review' | 'git' | 'browser' = activeThread?.reviewTab ?? 'review'

  const chatFindMatches = useMemo(() => {
    const q = chatFindQuery.trim().toLowerCase()
    if (!chatFindOpen || !q || !activeThread) return [] as string[]
    return activeThread.messages
      .filter((m) => m.content.toLowerCase().includes(q))
      .map((m) => m.id)
  }, [chatFindOpen, chatFindQuery, activeThread])

  useEffect(() => {
    if (!chatFindOpen || chatFindMatches.length === 0) return
    const safeIdx = ((chatFindIdx % chatFindMatches.length) + chatFindMatches.length) % chatFindMatches.length
    const msgId = chatFindMatches[safeIdx]
    const el = document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [chatFindOpen, chatFindIdx, chatFindMatches])

  useEffect(() => {
    const anyOverlay = Boolean(
      paletteOpen ||
        notifyOpen ||
        onboardingOpen ||
        contextMenu ||
        shareThreadId ||
        renameModal ||
        shortcutsOpen ||
        aboutOpen ||
        globalSearchOpen,
    )
    setBrowserOccluded('app-modal', anyOverlay)
  }, [paletteOpen, notifyOpen, onboardingOpen, contextMenu, shareThreadId, renameModal, shortcutsOpen, aboutOpen, globalSearchOpen])

  useEffect(() => {
    const onBrowserOpen = () => {
      if (!activeThreadId) return
      setThreads((prev) =>
        prev.map((t) =>
          t.id === activeThreadId
            ? { ...t, reviewTab: 'browser', reviewOpen: true, inspectorDismissed: false }
            : t,
        ),
      )
    }
    window.addEventListener('starark:browser-open', onBrowserOpen)
    return () => window.removeEventListener('starark:browser-open', onBrowserOpen)
  }, [activeThreadId])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const sc = settings.shortcuts
      if (matchesShortcut(e, getShortcutBinding(sc, 'globalSearch'))) {
        e.preventDefault()
        setGlobalSearchOpen((v) => !v)
        return
      }
      if (matchesShortcut(e, getShortcutBinding(sc, 'find'))) {
        const activeEl = document.activeElement as HTMLElement | null
        const inFilesPanel =
          Boolean(activeEl?.closest?.('[data-files-panel]')) ||
          Boolean(inspectorOpen && inspectorTab === 'files' && activeEl?.closest?.('aside'))
        if (inFilesPanel) {
          e.preventDefault()
          window.dispatchEvent(new CustomEvent('starark:find-in-files'))
          return
        }
        if (view === 'chat') {
          e.preventDefault()
          setChatFindOpen(true)
          window.setTimeout(() => chatFindInputRef.current?.focus(), 20)
        }
        return
      }
      if (matchesShortcut(e, getShortcutBinding(sc, 'newThread'))) {
        e.preventDefault()
        createNewThread()
        return
      }
      if (matchesShortcut(e, getShortcutBinding(sc, 'toggleSidebar'))) {
        e.preventDefault()
        setSidebarCollapsed((v) => !v)
        return
      }
      if (matchesShortcut(e, getShortcutBinding(sc, 'openSettings'))) {
        e.preventDefault()
        setView((v) => (v === 'settings' ? 'chat' : 'settings'))
        return
      }
      if (matchesShortcut(e, getShortcutBinding(sc, 'toggleInspector'))) {
        e.preventDefault()
        toggleInspector()
        return
      }
      if (matchesShortcut(e, getShortcutBinding(sc, 'shortcutsHelp'))) {
        e.preventDefault()
        setShortcutsOpen((v) => !v)
        return
      }
      if (e.key === 'Escape') {
        if (globalSearchOpen) {
          setGlobalSearchOpen(false)
        } else if (shortcutsOpen) {
          setShortcutsOpen(false)
        } else if (aboutOpen) {
          setAboutOpen(false)
        } else if (chatFindOpen) {
          setChatFindOpen(false)
        } else if (view === 'settings') {
          const tag = (document.activeElement as HTMLElement | null)?.tagName
          if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
            setView('chat')
          }
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view, inspectorOpen, inspectorTab, chatFindOpen, shortcutsOpen, aboutOpen, globalSearchOpen, settings.shortcuts])

  // Keep empty thread's repo synced with activeRepo
  useEffect(() => {
    if (!activeThread || !activeRepo) return
    if (activeThread.messages.length === 0 && activeThread.files.length === 0 && activeThread.repoPath !== activeRepo.path) {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === activeThread.id
            ? { ...t, repoPath: activeRepo.path, repoName: activeRepo.name, branch: activeRepo.branch }
            : t,
        ),
      )
    }
  }, [activeThread?.id, activeRepo?.path])

  // Watch mode when enabled
  useEffect(() => {
    if (!watchActive || !activeRepo?.path) {
      if (activeRepo?.path) void pollRepoWatch(activeRepo.path, false)
      return
    }
    const repoPath = activeRepo.path
    const repoName = activeRepo.name
    let busy = false
    const id = window.setInterval(async () => {
      if (busy) return
      const res = await pollRepoWatch(repoPath, true)
      if (res.changed.length > 0) {
        busy = true
        try {
          const chk = await runRepoCommand(repoPath, settings.defaultTestCmd)
          if (!chk.ok) {
            const errBody = (chk.stderr || chk.stdout).slice(0, 1500)
            setNotifications((n) => [
              {
                id: uid(),
                time: now(),
                repo: repoName,
                repoPath,
                title: `文件保存校验失败：${res.changed.slice(0, 2).join(', ')}`,
                desc: `${settings.defaultTestCmd} 返回退出码 ${chk.exitCode}，可点击下方按钮直接转交 Agent 修复。`,
                fixPrompt: `我刚保存了 ${res.changed.join(', ')}，运行 ${settings.defaultTestCmd} 报错 (exitCode=${chk.exitCode})：\n\`\`\`\n${errBody}\n\`\`\`\n请定位原因并修复。`,
                kind: 'alert',
                unread: true,
              },
              ...n,
            ])
            if (settings.nativeNotify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              new Notification(`${repoName} 保存校验未通过`, { body: `${res.changed[0]} 改动触发报错` })
            }
          }
        } finally {
          busy = false
        }
      }
    }, 2500)
    return () => {
      window.clearInterval(id)
      void pollRepoWatch(repoPath, false)
    }
  }, [watchActive, activeRepo?.path, activeRepo?.name, settings.defaultTestCmd, settings.nativeNotify])

  const patchThread = useCallback((id: string, fn: (t: AgentThread) => AgentThread) => {
    setThreads((prev) => prev.map((t) => (t.id === id ? fn(t) : t)))
  }, [])

  const createNewThreadForRepo = (repoId?: string) => {
    const targetRepo = (repoId ? repos.find((r) => r.id === repoId) : undefined) ?? activeRepo
    const emptyExisting = threads.find(
      (t) =>
        !t.archived &&
        t.messages.length === 0 &&
        t.files.length === 0 &&
        !runningMap[t.id] &&
        (!targetRepo || t.repoPath === targetRepo.path),
    )
    if (emptyExisting) {
      setActiveThreadId(emptyExisting.id)
      setConflictFiles([])
      setView('chat')
      return
    }
    const fresh = makeBlankThread(targetRepo)
    setThreads((prev) => [fresh, ...prev])
    setActiveThreadId(fresh.id)
    setConflictFiles([])
    setView('chat')
  }

  const createNewThread = () => createNewThreadForRepo(activeRepoId)

  const assignThreadRepo = (threadId: string, repoId: string) => {
    const targetRepo = repos.find((r) => r.id === repoId)
    if (!targetRepo) return
    patchThread(threadId, (t) => ({
      ...t,
      repoPath: targetRepo.path,
      repoName: targetRepo.name,
      branch: targetRepo.branch,
    }))
    setActiveRepoId(targetRepo.id)
  }

  const selectThread = (id: string) => {
    setActiveThreadId(id)
    setConflictFiles([])
    setView('chat')
  }

  const forkThreadFromMessage = (thread: AgentThread, msgId: string) => {
    const idx = thread.messages.findIndex((m) => m.id === msgId)
    const sliced = idx >= 0 ? thread.messages.slice(0, idx + 1) : [...thread.messages]
    const forked: AgentThread = {
      ...thread,
      id: `th-fork-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `${thread.title || '新对话'} (分支)`,
      messages: sliced,
      files: [],
      fileEdits: [],
      selectedFiles: undefined,
      applied: false,
      appliedFiles: undefined,
      sandbox: 'idle',
      worktreePath: undefined,
      inspectorDismissed: false,
      reviewOpen: false,
      reviewTab: 'review',
      error: undefined,
      activeRunCheckpoint: undefined,
      updatedAt: now(),
    }
    setThreads((prev) => [forked, ...prev])
    setActiveThreadId(forked.id)
    setView('chat')
    setIdeNotice({ ok: true, msg: tr('app.noticeForked') })
    window.setTimeout(() => setIdeNotice(null), 2400)
  }

  const closeInspector = () => {
    if (activeThread) {
      patchThread(activeThread.id, (t) => ({ ...t, reviewOpen: false, inspectorDismissed: true }))
    }
  }

  const toggleInspector = () => {
    if (!activeThread) return
    if (inspectorOpen) {
      closeInspector()
    } else {
      patchThread(activeThread.id, (t) => ({ ...t, reviewOpen: true, inspectorDismissed: false }))
    }
  }

  const openFiles = () => {
    if (!activeThread) return
    patchThread(activeThread.id, (t) => ({ ...t, reviewTab: 'files', reviewOpen: true }))
  }

  const openReview = () => {
    if (!activeThread) return
    patchThread(activeThread.id, (t) => ({ ...t, reviewTab: 'review', reviewOpen: true, inspectorDismissed: false }))
  }

  const openBrowser = () => {
    if (!activeThread) return
    patchThread(activeThread.id, (t) => ({ ...t, reviewTab: 'browser', reviewOpen: true, inspectorDismissed: false }))
  }

  const archiveThread = (id: string, archived: boolean) => {
    setThreads((prev) => {
      const next = prev.map((t) => (t.id === id ? { ...t, archived } : t))
      if (archived && activeThreadId === id) {
        const nextActive = next.find((t) => !t.archived)
        if (nextActive) {
          setActiveThreadId(nextActive.id)
        } else {
          const fresh = makeBlankThread(activeRepo)
          setActiveThreadId(fresh.id)
          return [fresh, ...next]
        }
      }
      return next
    })
    setIdeNotice({ ok: true, msg: archived ? tr('app.noticeArchived') : tr('app.noticeUnarchived') })
    window.setTimeout(() => setIdeNotice(null), 2600)
  }

  const togglePinThread = (id: string) => {
    patchThread(id, (t) => ({ ...t, pinned: !t.pinned }))
  }

  const renameThread = (id: string, title: string) => {
    const clean = title.trim()
    if (!clean) return
    patchThread(id, (t) => ({ ...t, title: clean }))
  }

  const renameRepo = (repoId: string, nextName: string) => {
    const clean = nextName.trim()
    if (!clean) return
    const target = repos.find((r) => r.id === repoId)
    if (!target) return
    setRepos((prev) => prev.map((r) => (r.id === repoId ? { ...r, name: clean } : r)))
    setThreads((prev) => prev.map((t) => (t.repoPath === target.path ? { ...t, repoName: clean } : t)))
    setIdeNotice({ ok: true, msg: tr('app.noticeRenamedRepo', { name: clean }) })
    window.setTimeout(() => setIdeNotice(null), 2200)
  }

  const deleteThread = (id: string) => {
    const removing = threads.find((t) => t.id === id)
    if (removing?.worktreePath && removing.repoPath) {
      void cleanupTaskWorktree(removing.repoPath, removing.worktreePath)
    }
    abortMap.current.get(id)?.abort()
    abortMap.current.delete(id)
    setRunningMap((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setThreads((prev) => {
      const rest = prev.filter((t) => t.id !== id)
      const visibleRest = rest.filter((t) => !t.archived)
      if (rest.length === 0) {
        const fresh = makeBlankThread(activeRepo)
        setActiveThreadId(fresh.id)
        return [fresh]
      }
      if (activeThreadId === id) {
        const nextActive = visibleRest[0] ?? rest[0]
        setActiveThreadId(nextActive.id)
      }
      return rest
    })
    setNotifications((n) => n.filter((item) => item.taskId !== id))
  }

  const cancelThreadRun = (threadId: string) => {
    const ctrl = abortMap.current.get(threadId)
    if (ctrl) {
      ctrl.abort()
      abortMap.current.delete(threadId)
    }
    patchThread(threadId, (t) => ({ ...t, activeRunCheckpoint: undefined }))
    setRunningMap((prev) => {
      const next = { ...prev }
      delete next[threadId]
      return next
    })
  }

  const executeLoopTurn = async (
    threadId: string,
    threadRepo: RepoItem,
    turnTitle: string,
    loopOpts: Omit<AgentLoopParams, 'signal' | 'onTraceUpdate' | 'onWorkspaceUpdate' | 'onCheckpoint'>,
    usedSkill?: Skill,
  ) => {
    const ctrl = new AbortController()
    abortMap.current.set(threadId, ctrl)
    setRunningMap((prev) => ({
      ...prev,
      [threadId]: loopOpts.resumeCheckpoint?.traces ?? loopOpts.resumeState?.traces ?? loopOpts.resumeAlign?.traces ?? [],
    }))
    const startedMs = Date.now()

    try {
      const res = await runAutonomousAgentTurn({
        ...loopOpts,
        signal: ctrl.signal,
        onCheckpoint: (cp) => {
          patchThread(threadId, (t) => ({ ...t, activeRunCheckpoint: cp }))
          const snap = persistSnapshotRef.current
          const nextThreads = snap.threads.map((t) => (t.id === threadId ? { ...t, activeRunCheckpoint: cp } : t))
          void saveSharedState({
            version: 1,
            view: snap.view,
            taskId: '',
            activeRepoId: snap.activeRepoId,
            activeSkillId: snap.activeSkillId,
            threads: nextThreads,
            activeThreadId: snap.activeThreadId,
            rt: {},
            repos: snap.repos,
            skillList: snap.skillList,
            settings: snap.settings,
            notifications: snap.notifications,
            savedAt: now(),
          })
        },
        onWorktreeReady: (wtPath) => {
          patchThread(threadId, (t) => ({ ...t, worktreePath: wtPath, worktreeIsolated: true }))
        },
        onTraceUpdate: (traces) => {
          setRunningMap((prev) => ({ ...prev, [threadId]: traces }))
        },
        onCommandStream: (info) => {
          setRunningCmdMap((prev) => ({ ...prev, [threadId]: info }))
        },
        onWorkspaceUpdate: (files, fileEdits, autoApplied) => {
          patchThread(threadId, (t) => ({
            ...t,
            files,
            fileEdits,
            applied: autoApplied ? true : t.applied && !files.some((f) => !t.appliedFiles?.includes(f.file)),
            sandbox: 'idle',
            selectedFiles: fileEdits.map((e) => e.file),
            ...(autoApplied ? { appliedFiles: fileEdits.map((e) => e.file) } : {}),
          }))
        },
      })

      if (res.aborted) {
        patchThread(threadId, (t) => ({
          ...t,
          updatedAt: now(),
          pendingCommand: undefined,
          activeRunCheckpoint: undefined,
          ...(res.traces.length > 0
            ? {
                messages: [
                  ...t.messages,
                  {
                    id: uid(),
                    role: 'assistant',
                    content: tr('app.noticeManualStop'),
                    time: now(),
                    traces: res.traces,
                  },
                ],
              }
            : {}),
        }))
        return
      }

      if (res.pendingAlignment) {
        patchThread(threadId, (t) => ({
          ...t,
          updatedAt: now(),
          files: res.files,
          fileEdits: res.fileEdits,
          activeRunCheckpoint: undefined,
          pendingAlignment: res.pendingAlignment,
        }))
        return
      }

      if (res.pendingCommand) {
        patchThread(threadId, (t) => ({
          ...t,
          updatedAt: now(),
          files: res.files,
          fileEdits: res.fileEdits,
          activeRunCheckpoint: undefined,
          pendingCommand: res.pendingCommand,
        }))
        return
      }

      const assistantTurn: ChatTurn = {
        id: uid(),
        role: 'assistant',
        content: res.ok ? res.summary : '',
        time: now(),
        traces: res.traces,
        editedFiles: res.files.map((f) => f.file),
        evidence: res.evidence,
        unverifiedEdits: res.unverifiedEdits,
        intentMode: res.intentMode,
        error: res.ok ? undefined : res.error,
        errorCode: res.ok ? undefined : res.errorCode,
        usage: res.usage,
      }

      patchThread(threadId, (t) => ({
        ...t,
        updatedAt: now(),
        pendingCommand: undefined,
        pendingAlignment: undefined,
        activeRunCheckpoint: undefined,
        ...(loopOpts.resumeAlign ? { alignFirst: false } : {}),
        files: res.files,
        fileEdits: res.fileEdits,
        applied: res.autoApplied ? true : t.applied,
        verified: res.autoApplied ? false : t.verified,
        selectedFiles: res.fileEdits.map((e) => e.file),
        ...(res.autoApplied ? { appliedFiles: res.fileEdits.map((e) => e.file) } : {}),
        ...(res.usage ? { usageTotal: mergeTokenUsage(t.usageTotal, res.usage) } : {}),
        messages: [...t.messages, assistantTurn],
      }))

      if (res.files.length > 0) {
        setNotifications((n) => [
          {
            id: uid(),
            time: now(),
            repo: threadRepo.name,
            title: turnTitle,
            desc: res.autoApplied
              ? `Agent 已写入 ${res.files.length} 个文件至工作区（可随时一键回滚）`
              : `Agent 已生成 ${res.files.length} 个文件变更，等待审阅应用`,
            kind: res.autoApplied ? 'success' : 'alert',
            unread: true,
            taskId: threadId,
          },
          ...n,
        ])
      }

      if (res.ok && usedSkill) {
        const elapsedSec = `${((Date.now() - startedMs) / 1000).toFixed(1)}s`
        setSkillList((list) =>
          list.map((s) =>
            s.id === usedSkill.id
              ? {
                  ...s,
                  runCount: s.runCount + 1,
                  lastRun: `刚刚 (${elapsedSec})`,
                  runs: [
                    {
                      id: uid(),
                      taskNo: threadRepo.name,
                      title: turnTitle,
                      status: 'passed',
                      duration: elapsedSec,
                      time: now(),
                    },
                    ...s.runs,
                  ],
                }
              : s,
          ),
        )
      }
    } catch (e) {
      patchThread(threadId, (t) => ({
        ...t,
        updatedAt: now(),
        pendingCommand: undefined,
        activeRunCheckpoint: undefined,
        messages: [
          ...t.messages,
          {
            id: uid(),
            role: 'assistant',
            content: '',
            time: now(),
            error: e instanceof Error ? e.message : String(e),
          },
        ],
      }))
    } finally {
      abortMap.current.delete(threadId)
      setRunningMap((prev) => {
        const next = { ...prev }
        delete next[threadId]
        return next
      })
    }
  }

  const sendMessageToThread = async (
    thread: AgentThread,
    params: { text: string; mentionedFiles: string[]; images?: ImageAttachment[]; skill?: Skill; forceIntentMode?: 'qa' | 'readonly' | 'coding' },
  ) => {
    const threadRepo = repos.find((r) => r.path === thread.repoPath) ?? activeRepo
    if (!threadRepo || runningMap[thread.id]) return

    const userTurn: ChatTurn = {
      id: uid(),
      role: 'user',
      content: params.text,
      time: now(),
      mentionedFiles: params.mentionedFiles.length > 0 ? params.mentionedFiles : undefined,
      images: params.images && params.images.length > 0 ? params.images : undefined,
      skillName: params.skill?.name,
    }

    if ((thread.writeMode === 'auto' || thread.writeMode === 'smart') && threadRepo.hasGit && !thread.snapshotRef) {
      void manageGitSnapshot({ path: threadRepo.path, action: 'create' }).then((snap) => {
        if (snap.ok && snap.ref) {
          patchThread(thread.id, (t) => ({ ...t, snapshotRef: { ref: snap.ref, time: now() } }))
        }
      })
    }

    const isFirstTurn = thread.messages.length === 0
    const nextTitle = isFirstTurn ? params.text.replace(/\s+/g, ' ').slice(0, 28) : thread.title
    const priorTurns = thread.messages

    openedInspectorInRunRef.current.delete(thread.id)
    patchThread(thread.id, (t) => ({
      ...t,
      title: nextTitle,
      repoPath: threadRepo.path,
      repoName: threadRepo.name,
      branch: threadRepo.branch,
      updatedAt: now(),
      pendingCommand: undefined,
      inspectorDismissed: false,
      error: undefined,
      messages: [...t.messages, userTurn],
    }))

    await executeLoopTurn(
      thread.id,
      threadRepo,
      nextTitle,
      {
        threadId: thread.id,
        repo: threadRepo,
        settings,
        writeMode: thread.writeMode,
        alignMode: Boolean(thread.alignFirst),
        priorTurns,
        userInput: params.text,
        mentionedFiles: params.mentionedFiles,
        images: params.images,
        existingEdits: thread.fileEdits,
        approvedCommands: thread.approvedCommands,
        worktreeIsolated: thread.worktreeIsolated,
        existingWorktreePath: thread.worktreePath,
        multiAgent: thread.multiAgent,
        skill: params.skill,
        skills: skillList,
        forceIntentMode: params.forceIntentMode,
      },
      params.skill,
    )
  }

  const resumeFromCheckpoint = async (
    thread: AgentThread,
    override?: { repos: RepoItem[]; settings: WorkbenchSettings; skills: Skill[] },
  ) => {
    const cp = thread.activeRunCheckpoint
    if (!cp || runningMap[thread.id]) return
    const repoPool = override?.repos ?? repos
    const useSettings = override?.settings ?? settings
    const skillPool = override?.skills ?? skillList
    const threadRepo = repoPool.find((r) => r.path === thread.repoPath) ?? repoPool[0]
    if (!threadRepo) return
    const usedSkill = cp.skillId ? skillPool.find((s) => s.id === cp.skillId) : undefined
    const bumpedCp = {
      ...cp,
      resumeCount: cp.resumeCount + 1,
      traces: [
        ...cp.traces,
        { id: uid(), tool: 'list_files' as const, label: '已从断点恢复继续执行', detail: '接续上次中断的工具循环', status: 'ok' as const },
      ],
    }
    patchThread(thread.id, (t) => ({ ...t, activeRunCheckpoint: bumpedCp }))
    await executeLoopTurn(
      thread.id,
      threadRepo,
      thread.title,
      {
        threadId: thread.id,
        repo: threadRepo,
        settings: useSettings,
        writeMode: thread.writeMode,
        alignMode: Boolean(thread.alignFirst),
        priorTurns: thread.messages,
        userInput: '',
        mentionedFiles: [],
        existingEdits: thread.fileEdits,
        approvedCommands: thread.approvedCommands,
        worktreeIsolated: thread.worktreeIsolated,
        existingWorktreePath: thread.worktreePath,
        multiAgent: thread.multiAgent,
        skill: usedSkill,
        resumeCheckpoint: bumpedCp,
      },
      usedSkill,
    )
  }

  useEffect(() => {
    if (!hydrated || !pendingResumeRef.current) return
    const pending = pendingResumeRef.current
    pendingResumeRef.current = null
    setActiveThreadId(pending.thread.id)
    setView('chat')
    void resumeFromCheckpoint(pending.thread, {
      repos: pending.repos,
      settings: pending.settings,
      skills: pending.skills,
    })
  }, [hydrated])

  const resolvePendingAlignment = async (thread: AgentThread, reply: string, startCoding: boolean) => {
    if (!thread.pendingAlignment || runningMap[thread.id]) return
    const threadRepo = repos.find((r) => r.path === thread.repoPath) ?? activeRepo
    if (!threadRepo) return
    const pa = thread.pendingAlignment
    const usedSkill = pa.skillId ? skillList.find((s) => s.id === pa.skillId) : undefined
    patchThread(thread.id, (t) => ({
      ...t,
      pendingAlignment: undefined,
      ...(startCoding ? { alignFirst: false } : {}),
    }))
    await executeLoopTurn(
      thread.id,
      threadRepo,
      thread.title,
      {
        threadId: thread.id,
        repo: threadRepo,
        settings,
        writeMode: thread.writeMode,
        alignMode: !startCoding,
        priorTurns: thread.messages,
        userInput: '',
        mentionedFiles: [],
        existingEdits: thread.fileEdits,
        skill: usedSkill,
        resumeAlign: {
          convMessages: pa.convMessages,
          traces: pa.traces,
          userReply: reply,
          startCoding,
        },
      },
      usedSkill,
    )
  }

  const resolvePendingCommand = async (thread: AgentThread, approved: boolean) => {
    if (!thread.pendingCommand || runningMap[thread.id]) return
    const threadRepo = repos.find((r) => r.path === thread.repoPath) ?? activeRepo
    if (!threadRepo) return
    const pc = thread.pendingCommand
    const usedSkill = pc.skillId ? skillList.find((s) => s.id === pc.skillId) : undefined
    patchThread(thread.id, (t) => ({
      ...t,
      pendingCommand: undefined,
      ...(approved ? { approvedCommands: Array.from(new Set([...(t.approvedCommands ?? []), pc.command])) } : {}),
    }))
    await executeLoopTurn(
      thread.id,
      threadRepo,
      thread.title,
      {
        threadId: thread.id,
        repo: threadRepo,
        settings,
        writeMode: thread.writeMode,
        priorTurns: thread.messages,
        userInput: '',
        mentionedFiles: [],
        existingEdits: thread.fileEdits,
        skill: usedSkill,
        resumeState: {
          convMessages: pc.convMessages,
          traces: pc.traces,
          command: pc.command,
          approved,
          pendingAction: pc.pendingAction,
        },
      },
      usedSkill,
    )
  }

  const startFixFromNotification = (item: NotificationItem) => {
    if (!item.fixPrompt) return
    const targetRepo = repos.find((r) => r.path === item.repoPath) ?? activeRepo
    if (!targetRepo) return
    const fresh = makeBlankThread(targetRepo)
    setThreads((prev) => [fresh, ...prev])
    setActiveThreadId(fresh.id)
    setView('chat')
    setNotifications((n) => n.map((x) => (x.id === item.id ? { ...x, unread: false } : x)))
    void sendMessageToThread(fresh, { text: item.fixPrompt, mentionedFiles: [] })
  }

  // Changes Inspector delivery actions
  const toggleThreadFile = (file: string) => {
    if (!activeThread || activeThread.applied) return
    const all = activeThread.fileEdits.map((e) => e.file)
    const current = activeThread.selectedFiles ?? all
    const next = current.includes(file) ? current.filter((f) => f !== file) : [...current, file]
    patchThread(activeThread.id, (t) => ({ ...t, error: undefined, sandbox: 'idle', selectedFiles: next }))
  }

  const runThreadSandbox = async () => {
    if (!activeThread || activeThread.sandbox === 'running' || activeThread.applied) return
    const all = activeThread.fileEdits
    const selected = activeThread.selectedFiles ? all.filter((e) => activeThread.selectedFiles!.includes(e.file)) : all
    if (selected.length === 0) {
      patchThread(activeThread.id, (t) => ({ ...t, error: '请至少勾选 1 个需要预演的文件' }))
      return
    }
    patchThread(activeThread.id, (t) => ({ ...t, error: undefined, sandbox: 'running' }))
    const res = await sandboxWorktreeVerify(
      activeThread.repoPath,
      settings.defaultTestCmd,
      selected.map((e) => ({ file: e.file, content: e.patchedContent })),
    )
    if (!res.ok) {
      patchThread(activeThread.id, (t) => ({
        ...t,
        sandbox: 'idle',
        error: `${res.message} (exitCode=${res.exitCode}): ${(res.stderr || res.stdout).slice(0, 240)}`,
      }))
      return
    }
    patchThread(activeThread.id, (t) => ({ ...t, sandbox: 'passed', error: undefined }))
  }

  const handleCompactContext = (threadId: string) => {
    const target = threads.find((t) => t.id === threadId)
    if (!target) return
    const res = compactThreadMessages(target.messages)
    patchThread(threadId, (t) => ({ ...t, messages: res.messages }))
    setIdeNotice({
      ok: true,
      msg: res.savedTokens > 0 ? tr('app.noticeCompacted', { tokens: formatTokenCount(res.savedTokens) }) : tr('app.noticeAlreadyCompact'),
    })
    window.setTimeout(() => setIdeNotice(null), 2600)
  }

  const handleHandoverNewThread = (thread: AgentThread) => {
    const targetRepo = repos.find((r) => r.path === thread.repoPath) ?? activeRepo
    const fresh = makeBlankThread(targetRepo)
    setThreads((prev) => [fresh, ...prev])
    setActiveThreadId(fresh.id)
    setView('chat')
    setHandoverSeed({ id: Date.now(), threadId: fresh.id, text: buildHandoverPrompt(thread) })
  }

  const approveThreadChanges = async (force = false) => {
    if (!activeThread || activeThread.applied) return
    const all = activeThread.fileEdits
    const selected = activeThread.selectedFiles ? all.filter((e) => activeThread.selectedFiles!.includes(e.file)) : all
    if (selected.length === 0) {
      patchThread(activeThread.id, (t) => ({ ...t, error: '请至少勾选 1 个要写入的变更文件' }))
      return
    }
    const hitRule = settings.protectedPaths.find((rule) => {
      const prefix = rule.replace(/\*.*$/, '')
      return prefix && selected.some((f) => f.file.includes(prefix))
    })
    if (hitRule) {
      patchThread(activeThread.id, (t) => ({ ...t, error: `安全红线拦截：命中受保护规则「${hitRule}」` }))
      return
    }
    setConflictFiles([])
    const writeRes = await applyFilePatches(
      activeThread.repoPath,
      activeThread.id,
      selected.map((e) => ({ file: e.file, content: e.patchedContent })),
      {
        expectedOriginals: selected.map((e) => ({ file: e.file, expectedContent: e.originalContent, isNew: e.isNew })),
        force,
      },
    )
    if (!writeRes.ok) {
      if (writeRes.conflictFiles?.length) setConflictFiles(writeRes.conflictFiles)
      patchThread(activeThread.id, (t) => ({ ...t, error: `写入磁盘失败：${writeRes.message}` }))
      return
    }
    if (activeThread.worktreePath) {
      void cleanupTaskWorktree(activeThread.repoPath, activeThread.worktreePath)
    }
    const appliedNames = selected.map((e) => e.file)
    patchThread(activeThread.id, (t) => ({
      ...t,
      applied: true,
      verified: false,
      worktreePath: undefined,
      error: undefined,
      appliedFiles: appliedNames,
      updatedAt: now(),
    }))
    const verifyRes = await runRepoCommand(activeThread.repoPath, settings.defaultTestCmd)
    patchThread(activeThread.id, (t) =>
      t.applied
        ? {
            ...t,
            verified: verifyRes.ok,
            error: verifyRes.ok
              ? undefined
              : `已写入工作区，但校验未通过 (exitCode=${verifyRes.exitCode})：${(verifyRes.stderr || verifyRes.stdout).slice(0, 220)}`,
          }
        : t,
    )
  }

  const smartMergeConflicts = async () => {
    if (!activeThread || activeThread.applied || mergingConflict) return
    const targetFiles = conflictFiles.length > 0 ? conflictFiles : activeThread.fileEdits.map((e) => e.file)
    const relevantEdits = activeThread.fileEdits.filter((e) => targetFiles.includes(e.file))
    if (relevantEdits.length === 0) return

    setMergingConflict(true)
    try {
      const mergeRes = await previewThreeWayMerge(
        activeThread.repoPath,
        relevantEdits.map((e) => ({
          file: e.file,
          originalContent: e.originalContent,
          patchedContent: e.patchedContent,
          isNew: e.isNew,
        })),
      )

      const updatedEdits: FileEditPayload[] = activeThread.fileEdits.map((e) => ({ ...e }))
      const trueConflicts: { edit: FileEditPayload; diskContent: string }[] = []
      let cleanCount = 0

      for (const r of mergeRes.results) {
        const idx = updatedEdits.findIndex((e) => e.file === r.file)
        if (idx < 0) continue
        if (r.status === 'clean_merged' || r.status === 'unchanged') {
          updatedEdits[idx] = {
            ...updatedEdits[idx],
            originalContent: r.diskContent,
            patchedContent: r.mergedContent,
          }
          cleanCount++
        } else {
          trueConflicts.push({ edit: updatedEdits[idx], diskContent: r.diskContent })
        }
      }

      let aiMergedCount = 0
      const failedFiles: string[] = []
      if (trueConflicts.length > 0) {
        const customMergeProv = settings.mergeRoute?.providerId
          ? settings.providers.find((p) => p.id === settings.mergeRoute!.providerId && p.enabled)
          : undefined
        const route =
          customMergeProv && settings.mergeRoute?.model
            ? settings.mergeRoute
            : settings.routes.coding
        const prov = settings.providers.find((p) => p.id === route.providerId && p.enabled)
        if (!prov || !route.model || (!prov.isLocal && !prov.apiKey.trim())) {
          patchThread(activeThread.id, (t) => ({
            ...t,
            error: `三方自动合并已完成 ${cleanCount} 个无冲突文件；以下文件存在重叠冲突且尚未配置可用模型进行智能融合：${trueConflicts.map((x) => x.edit.file).join(', ')}`,
          }))
          return
        }

        for (const tc of trueConflicts) {
          const d = computeLineDiff(tc.edit.originalContent, tc.edit.patchedContent, 3)
          const diffSnippet = d.lines.map((l) => `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '}${l.text}`).join('\n').slice(0, 6000)
          const res = await callProviderChatWithRetry({
            kind: providerKind(prov.id, prov.baseUrl, prov.kind),
            baseUrl: prov.baseUrl,
            apiKey: prov.apiKey,
            model: route.model,
            strength: route.strength,
            systemPrompt: [
              '你是精确的代码冲突融合专家。磁盘上的目标文件在 Agent 修改期间被另一任务/编辑器改动过。',
              '请将「本轮 Agent 补丁的意图与改动」完整、无损地融合到「当前磁盘最新全文」中，保留磁盘最新代码中与本轮无关的新增改动。',
              '严格只输出融合后的完整文件代码（不要 markdown 代码块包裹，不要任何解释文字）。',
            ].join('\n'),
            userPrompt: [
              `任务目标：${activeThread.title}`,
              `文件路径：${tc.edit.file}`,
              `\n[本轮补丁 Diff 意图]\n${diffSnippet}`,
              `\n[当前磁盘最新全文]\n${tc.diskContent.slice(0, 32000)}`,
            ].join('\n'),
          })
          if (res.ok && res.content.trim()) {
            let fused = res.content.trim()
            if (/^```/.test(fused)) {
              fused = fused.replace(/^```[^\n]*\n?/, '').replace(/```\s*$/, '')
            }
            const idx = updatedEdits.findIndex((e) => e.file === tc.edit.file)
            if (idx >= 0) {
              updatedEdits[idx] = {
                ...updatedEdits[idx],
                originalContent: tc.diskContent,
                patchedContent: fused,
              }
              aiMergedCount++
            }
          } else {
            failedFiles.push(tc.edit.file)
          }
        }
      }

      const rebuiltFiles: DiffFile[] = updatedEdits.map((e) => {
        const d = computeLineDiff(e.originalContent, e.patchedContent)
        const addCount = d.lines.filter((l) => l.type === 'add').length
        const delCount = d.lines.filter((l) => l.type === 'del').length
        return {
          file: e.file,
          badge: e.isNew ? `+${addCount} 新增` : `-${delCount}, +${addCount}`,
          startLine: d.startLine,
          lines: d.lines,
        }
      })

      setConflictFiles(failedFiles)
      patchThread(activeThread.id, (t) => ({
        ...t,
        files: rebuiltFiles,
        fileEdits: updatedEdits,
        sandbox: 'idle',
        error: failedFiles.length > 0 ? `以下文件智能融合失败，请手动核对或强制覆盖：${failedFiles.join(', ')}` : undefined,
      }))
      if (failedFiles.length === 0) {
        setIdeNotice({
          ok: true,
          msg: `已完成合并（三方无冲突 ${cleanCount} 个，AI 智能融合 ${aiMergedCount} 个），请核对最新 Diff 后点击「应用补丁」`,
        })
        window.setTimeout(() => setIdeNotice(null), 3500)
      }
    } finally {
      setMergingConflict(false)
    }
  }

  const rollbackThreadChanges = async () => {
    if (!activeThread || !activeThread.applied) return
    const rbRes = await rollbackFilePatches(activeThread.id)
    if (!rbRes.ok) {
      patchThread(activeThread.id, (t) => ({ ...t, error: `回滚失败：${rbRes.message}` }))
      return
    }
    patchThread(activeThread.id, (t) => ({
      ...t,
      applied: false,
      verified: false,
      sandbox: 'idle',
      committedHash: undefined,
      error: undefined,
      updatedAt: now(),
    }))
  }

  const discardThreadChanges = () => {
    if (!activeThread || activeThread.applied) return
    if (activeThread.worktreePath) {
      void cleanupTaskWorktree(activeThread.repoPath, activeThread.worktreePath)
    }
    setConflictFiles([])
    patchThread(activeThread.id, (t) => ({
      ...t,
      files: [],
      fileEdits: [],
      selectedFiles: undefined,
      appliedFiles: undefined,
      worktreePath: undefined,
      sandbox: 'idle',
      inspectorDismissed: true,
      reviewOpen: false,
      error: undefined,
    }))
  }

  const commitThreadChanges = async (msg: string) => {
    if (!activeThread || !activeThread.applied) return
    const filesToCommit = activeThread.appliedFiles?.length
      ? activeThread.appliedFiles
      : activeThread.fileEdits.map((e) => e.file)
    const res = await gitCommitFiles(activeThread.repoPath, filesToCommit, msg)
    if (!res.ok) {
      patchThread(activeThread.id, (t) => ({ ...t, error: `Git 提交失败：${res.message}` }))
      return
    }
    patchThread(activeThread.id, (t) => ({ ...t, committedHash: res.hash, error: undefined }))
  }

  const handleOpenIde = async (repoPath: string, file: string, line: number) => {
    const res = await openInIde(repoPath, file, line, settings.ide)
    setIdeNotice({ ok: res.ok, msg: res.message })
    window.setTimeout(() => setIdeNotice(null), 3500)
  }

  // Skills management
  const activeSkill = skillList.find((s) => s.id === activeSkillId) ?? skillList[0]
  const handleAddSkill = () => {
    const newId = `sk-custom-${Date.now()}`
    const created: Skill = {
      id: newId,
      name: `自定义编码技能 ${skillList.length + 1}`,
      desc: '可通过输入框 / 唤起的复用指令模板',
      icon: 'zap',
      enabled: true,
      agentId: 'feature' as AgentKindId,
      promptTemplate: '请结合当前代码上下文，按最小改动原则实现需求并跑一次类型校验。',
      constraints: '修改保持最小作用域；涉及公共类型时同步检查调用方。',
      sandboxCmd: settings.defaultTestCmd,
      maxFiles: 5,
      keepAssertions: true,
      debate: false,
      runCount: 0,
      lastRun: '尚未复用',
      runs: [],
    }
    setSkillList((list) => [...list, created])
    setActiveSkillId(newId)
    setView('skill')
  }

  const updateSkill = (id: string, p: Partial<Skill>) => {
    setSkillList((list) => list.map((s) => (s.id === id ? { ...s, ...p } : s)))
  }

  const deleteSkill = (id: string) => {
    setSkillList((list) => {
      const rest = list.filter((s) => s.id !== id)
      if (activeSkillId === id && rest[0]) setActiveSkillId(rest[0].id)
      return rest
    })
    setView('chat')
  }

  const testSkillCommand = async (cmd: string) => {
    if (!activeRepo) return { ok: false, exitCode: -1, durationMs: 0, output: '未接入本地项目' }
    const res = await runRepoCommand(activeRepo.path, cmd)
    return { ok: res.ok, exitCode: res.exitCode, durationMs: res.durationMs, output: (res.stderr || res.stdout).trim() }
  }

  const refineSkillWithAi = async (sk: Skill, extraReq: string): Promise<{ ok: boolean; message: string; patch?: Partial<Skill> }> => {
    const route = settings.routes.coding
    const prov = settings.providers.find((p) => p.id === route.providerId && p.enabled)
    if (!prov || !route.model || (!prov.isLocal && !prov.apiKey.trim())) {
      return { ok: false, message: '请先在「设置中心 → 模型与引擎」配置主力模型与 Key 后再润色技能。' }
    }
    const res = await callProviderChatWithRetry({
      kind: providerKind(prov.id, prov.baseUrl, prov.kind),
      baseUrl: prov.baseUrl,
      apiKey: prov.apiKey,
      model: route.model,
      strength: route.strength,
      systemPrompt: '你是编码工作流架构师。根据用户的补充要求，优化技能的指令模板与编码红线。严格只输出 JSON：{"promptTemplate":"...","constraints":"..."}',
      userPrompt: `技能名：${sk.name}\n当前指令模板：${sk.promptTemplate}\n当前编码红线：${sk.constraints}\n\n用户补充要求：${extraReq}`,
    })
    if (!res.ok) return { ok: false, message: `请求模型失败：${res.message}` }
    const cleaned = res.content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim()
    const s = cleaned.indexOf('{')
    const e = cleaned.lastIndexOf('}')
    try {
      const parsed = JSON.parse(s >= 0 && e > s ? cleaned.slice(s, e + 1) : cleaned) as { promptTemplate?: string; constraints?: string }
      if (!parsed.promptTemplate && !parsed.constraints) return { ok: false, message: '模型未返回有效模板字段' }
      return {
        ok: true,
        message: '已更新',
        patch: {
          ...(parsed.promptTemplate ? { promptTemplate: parsed.promptTemplate } : {}),
          ...(parsed.constraints ? { constraints: parsed.constraints } : {}),
        },
      }
    } catch {
      return { ok: false, message: `模型返回格式非 JSON：${res.content.slice(0, 120)}` }
    }
  }

  const retryLastTurn = (thread: AgentThread) => {
    if (runningMap[thread.id]) return
    const threadRepo = repos.find((r) => r.path === thread.repoPath) ?? activeRepo
    if (!threadRepo) return
    const lastUserIdx = [...thread.messages].reverse().findIndex((m) => m.role === 'user')
    if (lastUserIdx < 0) return
    const userIdx = thread.messages.length - 1 - lastUserIdx
    const userTurn = thread.messages[userIdx]
    const priorTurns = thread.messages.slice(0, userIdx)
    const trimmedMsgs = thread.messages.slice(0, userIdx + 1)
    const usedSkill = userTurn.skillName ? skillList.find((s) => s.name === userTurn.skillName) : undefined
    openedInspectorInRunRef.current.delete(thread.id)
    patchThread(thread.id, (t) => ({
      ...t,
      messages: trimmedMsgs,
      error: undefined,
      activeRunCheckpoint: undefined,
    }))
    void executeLoopTurn(
      thread.id,
      threadRepo,
      thread.title,
      {
        threadId: thread.id,
        repo: threadRepo,
        settings,
        writeMode: thread.writeMode,
        alignMode: Boolean(thread.alignFirst),
        priorTurns,
        userInput: userTurn.content,
        mentionedFiles: userTurn.mentionedFiles ?? [],
        existingEdits: thread.fileEdits,
        approvedCommands: thread.approvedCommands,
        skill: usedSkill,
      },
      usedSkill,
    )
  }

  // Isolate uncaught runtime errors & Vite HMR compile errors while keeping Agent tasks alive
  useEffect(() => {
    const onWinError = (ev: ErrorEvent) => {
      if (ev.message) setUiFault(ev.message)
    }
    const onRejection = (ev: PromiseRejectionEvent) => {
      const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason ?? '')
      if (msg && !/AbortError|请求已取消/i.test(msg)) setUiFault(msg)
    }
    window.addEventListener('error', onWinError)
    window.addEventListener('unhandledrejection', onRejection)
    const hot = (import.meta as unknown as {
      hot?: {
        on: (ev: string, cb: (p: { err?: { message?: string } }) => void) => void
        off: (ev: string, cb: (p: { err?: { message?: string } }) => void) => void
      }
    }).hot
    const onViteErr = (payload: { err?: { message?: string } }) => {
      const m = payload?.err?.message
      if (m) setUiFault(`Vite 热更新编译异常（后台 Agent 任务未中断）：${m}`)
    }
    hot?.on('vite:error', onViteErr)
    return () => {
      window.removeEventListener('error', onWinError)
      window.removeEventListener('unhandledrejection', onRejection)
      hot?.off('vite:error', onViteErr)
    }
  }, [])

  // Intercept native context menu globally & open throttled desktop ContextMenu
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const ts = Date.now()
      if (ts - lastContextMenuAtRef.current < 50) return
      lastContextMenuAtRef.current = ts

      const target = e.target as HTMLElement | null
      const snap = persistSnapshotRef.current
      const fileEl = target?.closest<HTMLElement>('[data-file-path]')
      const filePath = fileEl?.dataset.filePath
      const dirEl = !filePath ? target?.closest<HTMLElement>('[data-dir-path]') : null
      const dirPath = dirEl?.dataset.dirPath

      if (filePath || dirPath) {
        const relPath = filePath || dirPath || ''
        const isDir = Boolean(dirPath && !filePath)
        const baseRepoPath = (snap.threads.find((t) => t.id === snap.activeThreadId)?.repoPath || activeRepo?.path || '').replace(/[\\/]+$/, '')
        const absPath = baseRepoPath ? `${baseRepoPath}/${relPath}` : relPath
        const execContextCmd = async (label: string, cmd: string) => {
          setIdeNotice({ ok: true, msg: `正在执行 ${label}…` })
          const res = await runRepoCommand(baseRepoPath, cmd)
          const preview = (res.stdout || res.stderr || '').trim().split(/\r?\n/).slice(-2).join(' | ').slice(0, 120)
          setIdeNotice({
            ok: res.ok,
            msg: res.ok ? `${label} 完成${preview ? `: ${preview}` : ''}` : `${label} 失败 (${res.exitCode})${preview ? `: ${preview}` : ''}`,
          })
          window.setTimeout(() => setIdeNotice(null), 4000)
        }

        const specialItems: { id: string; label: string; icon: JSX.Element; onSelect: () => void; dividerAfter?: boolean }[] = []
        if (!isDir) {
          const lower = relPath.toLowerCase()
          const baseName = lower.split('/').pop() || lower
          if (baseName === 'package.json') {
            specialItems.push(
              {
                id: 'pkg-install',
                label: tr('app.ctxPkgInstall'),
                icon: <Play size={13} />,
                onSelect: () => void execContextCmd('npm install', 'npm install'),
              },
              {
                id: 'pkg-build',
                label: tr('app.ctxPkgBuild'),
                icon: <Play size={13} />,
                onSelect: () => void execContextCmd('npm run build', 'npm run build'),
              },
              {
                id: 'pkg-tsc',
                label: tr('app.ctxPkgTsc'),
                icon: <Play size={13} />,
                onSelect: () => void execContextCmd('tsc --noEmit', 'npx tsc --noEmit'),
                dividerAfter: true,
              },
            )
          } else if (/\.(test|spec)\.(ts|tsx|js|jsx|mjs)$/.test(lower)) {
            specialItems.push({
              id: 'run-test-file',
              label: tr('app.ctxRunTest', { name: relPath.split('/').pop() ?? relPath }),
              icon: <Play size={13} />,
              onSelect: () => void execContextCmd('Test', `npx vitest run "${relPath}"`),
              dividerAfter: true,
            })
          } else if (lower.endsWith('.py')) {
            specialItems.push({
              id: 'run-py-file',
              label: tr('app.ctxRunPy'),
              icon: <Play size={13} />,
              onSelect: () => void execContextCmd('Python', `python "${relPath}"`),
              dividerAfter: true,
            })
          } else if (lower.endsWith('.sh') || lower.endsWith('.ps1')) {
            specialItems.push({
              id: 'run-shell-file',
              label: tr('app.ctxRunScript'),
              icon: <Play size={13} />,
              onSelect: () =>
                void execContextCmd(
                  'Script',
                  lower.endsWith('.ps1') ? `powershell -ExecutionPolicy Bypass -File "${relPath}"` : `bash "${relPath}"`,
                ),
              dividerAfter: true,
            })
          } else if (lower.endsWith('.md') || lower.endsWith('.mdx')) {
            specialItems.push({
              id: 'preview-md-file',
              label: tr('app.ctxPreviewMd'),
              icon: <Eye size={13} />,
              onSelect: () => {
                if (activeThread) {
                  patchThread(activeThread.id, (t) => ({ ...t, reviewTab: 'files', reviewOpen: true }))
                }
                window.setTimeout(() => {
                  window.dispatchEvent(new CustomEvent('starark:open-file', { detail: { file: relPath, preview: true } }))
                }, 40)
              },
              dividerAfter: true,
            })
          }
        }

        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            {
              id: 'mention-in-chat',
              label: isDir ? tr('app.ctxMentionDir') : tr('app.ctxMentionFile'),
              icon: isDir ? <FolderOpen size={13} /> : <FileCode2 size={13} />,
              onSelect: () => {
                setMentionSeed({ id: Date.now(), file: relPath })
                setView('chat')
              },
              dividerAfter: specialItems.length === 0,
            },
            ...specialItems,
            {
              id: 'open-in-ide',
              label: tr('app.ctxOpenIde', { ide: settings.ide }),
              icon: <ExternalLink size={13} />,
              onSelect: () => void handleOpenIde(baseRepoPath, relPath, 1),
            },
            {
              id: 'copy-rel-path',
              label: tr('app.ctxCopyRel'),
              icon: <Copy size={13} />,
              onSelect: () => void copyTextToClipboard(relPath),
            },
            {
              id: 'copy-abs-path',
              label: tr('app.ctxCopyAbs'),
              icon: <Copy size={13} />,
              onSelect: () => void copyTextToClipboard(absPath),
            },
          ],
        })
        return
      }

      const threadEl = target?.closest<HTMLElement>('[data-thread-id]')
      const threadId = threadEl?.dataset.threadId

      if (threadId) {
        const th = snap.threads.find((t) => t.id === threadId)
        if (!th) return
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            {
              id: 'open',
              label: tr('app.ctxOpenThread'),
              icon: <MessageSquarePlus size={13} />,
              onSelect: () => selectThread(th.id),
            },
            {
              id: 'pin',
              label: th.pinned ? tr('app.ctxUnpin') : tr('app.ctxPin'),
              icon: th.pinned ? <PinOff size={13} /> : <Pin size={13} />,
              onSelect: () => togglePinThread(th.id),
            },
            {
              id: 'rename',
              label: tr('app.ctxRename'),
              icon: <Pencil size={13} />,
              onSelect: () => setRenameModal({ id: th.id, title: th.title || tr('sidebar.newThreadTitle') }),
            },
            {
              id: 'share',
              label: tr('app.ctxShare'),
              icon: <Share2 size={13} />,
              onSelect: () => setShareThreadId(th.id),
              dividerAfter: true,
            },
            {
              id: 'archive',
              label: th.archived ? tr('app.ctxUnarchive') : tr('app.ctxArchive'),
              icon: th.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />,
              onSelect: () => archiveThread(th.id, !th.archived),
            },
            {
              id: 'delete',
              label: tr('app.ctxDelete'),
              icon: <Trash2 size={13} />,
              danger: true,
              onSelect: () => deleteThread(th.id),
            },
          ],
        })
        return
      }

      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        const start = target.selectionStart ?? 0
        const end = target.selectionEnd ?? 0
        const hasSel = end > start
        const selected = hasSel ? target.value.slice(start, end) : ''
        const canEdit = !target.readOnly && !target.disabled
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            {
              id: 'cut',
              label: tr('app.ctxCut'),
              icon: <Scissors size={13} />,
              disabled: !hasSel || !canEdit,
              onSelect: () => {
                void copyTextToClipboard(selected)
                target.setRangeText('', start, end, 'end')
                target.dispatchEvent(new Event('input', { bubbles: true }))
              },
            },
            {
              id: 'copy',
              label: tr('app.ctxCopy'),
              icon: <Copy size={13} />,
              disabled: !hasSel,
              onSelect: () => void copyTextToClipboard(selected),
            },
            {
              id: 'paste',
              label: tr('app.ctxPaste'),
              icon: <Quote size={13} />,
              disabled: !canEdit,
              onSelect: () => {
                void readClipboardText().then((txt) => {
                  if (!txt) return
                  target.focus()
                  target.setRangeText(txt, start, end, 'end')
                  target.dispatchEvent(new Event('input', { bubbles: true }))
                })
              },
              dividerAfter: true,
            },
            {
              id: 'select-all',
              label: tr('app.ctxSelectAll'),
              shortcut: formatShortcutLabel('Mod+A'),
              onSelect: () => {
                target.focus()
                target.select()
              },
            },
          ],
        })
        return
      }

      const selText = window.getSelection()?.toString().trim() ?? ''
      if (selText) {
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            {
              id: 'copy-sel',
              label: tr('app.ctxCopySel'),
              icon: <Copy size={13} />,
              onSelect: () => void copyTextToClipboard(selText),
            },
            {
              id: 'quote-sel',
              label: tr('app.ctxQuoteSel'),
              icon: <Quote size={13} />,
              onSelect: () => {
                setView('chat')
                setQuoteSeed({ id: Date.now(), text: selText.slice(0, 1200) })
              },
              dividerAfter: true,
            },
            {
              id: 'new-thread',
              label: tr('app.ctxNewChat'),
              icon: <MessageSquarePlus size={13} />,
              onSelect: createNewThread,
            },
          ],
        })
        return
      }

      const curThread = snap.threads.find((t) => t.id === snap.activeThreadId)
      const curRepo = snap.repos.find((r) => r.id === snap.activeRepoId) ?? snap.repos[0]
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          {
            id: 'new',
            label: tr('app.ctxNewThread'),
            icon: <MessageSquarePlus size={13} />,
            shortcut: formatShortcutLabel('Mod+N'),
            onSelect: createNewThread,
          },
          {
            id: 'inspector',
            label: inspectorOpen ? tr('app.ctxCollapseReview') : tr('app.ctxExpandReview'),
            icon: <PanelRightOpen size={13} />,
            onSelect: toggleInspector,
          },
          ...(curThread
            ? [
                {
                  id: 'share-cur',
                  label: tr('app.ctxShareCur'),
                  icon: <Share2 size={13} />,
                  onSelect: () => setShareThreadId(curThread.id),
                },
              ]
            : []),
          {
            id: 'cmd',
            label: tr('app.ctxCmdPalette'),
            icon: <Command size={13} />,
            shortcut: formatShortcutLabel('Mod+K'),
            onSelect: () => setPaletteOpen(true),
            dividerAfter: true,
          },
          ...(curRepo
            ? [
                {
                  id: 'copy-repo',
                  label: tr('app.ctxCopyRepoPath', { name: curRepo.name }),
                  icon: <Copy size={13} />,
                  onSelect: () => {
                    void copyTextToClipboard(curRepo.path)
                    setIdeNotice({ ok: true, msg: tr('app.ctxCopiedRepoPath', { path: curRepo.path }) })
                    window.setTimeout(() => setIdeNotice(null), 2200)
                  },
                },
              ]
            : []),
          {
            id: 'settings',
            label: tr('app.ctxOpenSettings'),
            icon: <Settings size={13} />,
            onSelect: () => setView('settings'),
          },
        ],
      })
    }

    window.addEventListener('contextmenu', handleContextMenu, true)
    return () => window.removeEventListener('contextmenu', handleContextMenu, true)
  }, [inspectorOpen, activeThreadId])

  const completeOnboarding = (repo: Omit<RepoItem, 'id'>, level: SecurityLevel) => {
    const newId = uid()
    const item: RepoItem = { id: newId, ...repo }
    setRepos((r) => [...r, item])
    setActiveRepoId(newId)
    setSettings((s) => ({
      ...s,
      securityLevel: level,
      sandboxMode: repo.hasGit && repo.hasCommits ? s.sandboxMode : '本地隔离目录',
    }))
    setNotifications((n) => [
      {
        id: uid(),
        time: now(),
        repo: repo.name,
        title: `已接入本地项目 ${repo.name}`,
        desc: repo.hasGit
          ? `分支 ${repo.branch} 已就绪，可直接用自然语言向 Agent 下达开发或排查任务。`
          : '已以无 Git 普通目录模式接入，可读取文件并生成/应用补丁。',
        kind: 'success',
        unread: true,
      },
      ...n,
    ])
  }

  const removeRepo = (id: string) => {
    setRepos((r) => {
      const next = r.filter((x) => x.id !== id)
      if (activeRepoId === id) setActiveRepoId(next[0]?.id ?? '')
      return next
    })
  }

  const resetAll = () => {
    void clearSharedState()
    const fresh = makeBlankThread()
    setThreads([fresh])
    setActiveThreadId(fresh.id)
    setRepos(initRepos)
    setActiveRepoId('')
    setSkillList(baseSkills)
    setActiveSkillId(baseSkills[0]?.id ?? '')
    setSettings(defaultSettings)
    setNotifications(initialNotifications)
    setWatchActive(false)
    setView('chat')
    setSavedAt(now())
  }

  // Derive global audit entries from thread tool traces & edits for NotificationsDrawer export
  const globalAudit = useMemo(
    () =>
      threads
        .flatMap((th) =>
          th.messages.flatMap((m) =>
            (m.traces ?? []).map((tr) => ({
              taskNo: th.title.slice(0, 14) || '对话',
              log: {
                id: tr.id,
                time: m.time || th.updatedAt,
                kind: (tr.status === 'error' ? 'rollback' : tr.tool === 'sandbox_verify' ? 'sandbox' : 'auto') as AuditKind,
                title: tr.label,
                desc: tr.detail,
                actor: th.repoName || 'Agent',
              },
            })),
          ),
        )
        .reverse(),
    [threads],
  )

  const runningThreadIds = Object.keys(runningMap)
  const isCurrentRunning = Boolean(activeThread && runningMap[activeThread.id])
  const threadStatus = activeThread
    ? isCurrentRunning || activeThread.sandbox === 'running'
      ? 'running'
      : activeThread.applied
        ? 'done'
        : activeThread.files.length > 0
          ? 'pending'
          : activeThread.messages.length === 0
            ? 'idle'
            : 'done'
    : 'idle'

  const codingRoute = settings.routes.coding
  const codingProv = settings.providers.find((p) => p.id === codingRoute.providerId && p.enabled)
  const codingModelReady = Boolean(codingProv && codingRoute.model && (codingProv.isLocal || codingProv.apiKey.trim()))

  const threadRepo = activeThread ? repos.find((r) => r.path === activeThread.repoPath) ?? activeRepo : activeRepo
  const concurrentConflicts = useMemo(() => {
    if (!activeThread || activeThread.files.length === 0) return []
    const myFiles = new Set(activeThread.files.map((f) => f.file))
    const out: { file: string; threadTitle: string }[] = []
    for (const other of threads) {
      if (other.id === activeThread.id || other.archived) continue
      if (other.repoPath !== activeThread.repoPath) continue
      if (!runningMap[other.id] && other.applied) continue
      for (const f of other.files) {
        if (myFiles.has(f.file)) {
          out.push({ file: f.file, threadTitle: other.title || '未命名对话' })
        }
      }
    }
    return out
  }, [activeThread, threads, runningMap])
  const unreadCount = notifications.filter((n) => n.unread).length

  return (
    <I18nProvider
      locale={settings.locale ?? 'zh-CN'}
      onChangeLocale={(locale) => setSettings((s) => ({ ...s, locale }))}
    >
    <div className="h-full flex flex-col bg-white text-slate-800">
      <TopBar
        view={view}
        activeThread={activeThread}
        activeSkill={activeSkill}
        status={threadStatus}
        threads={threads}
        skills={skillList}
        repos={repos}
        activeRepoId={activeRepoId}
        onPickRepo={(rid) => setActiveRepoId(rid)}
        onOpenOnboarding={() => setOnboardingOpen(true)}
        open={paletteOpen}
        setOpen={setPaletteOpen}
        onNewThread={createNewThread}
        onPickThread={selectThread}
        onPickSkill={(sid) => { setActiveSkillId(sid); setView('skill') }}
        onNavigate={setView}
        onRunTests={() => void runThreadSandbox()}
        onApprove={() => void approveThreadChanges()}
        unreadCount={unreadCount}
        onOpenNotify={() => setNotifyOpen(true)}
        ideName={settings.ide}
        watchActive={watchActive}
        onToggleWatch={() => {
          if (!watchActive && typeof Notification !== 'undefined' && Notification.permission === 'default') {
            void Notification.requestPermission()
          }
          setWatchActive((v) => !v)
        }}
        onOpenIde={(file, line) => {
          if (activeThread) void handleOpenIde(activeThread.repoPath, file, line)
        }}
        onToggleMobileSidebar={() => setMobileSidebarOpen((v) => !v)}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
      />

      {ideNotice && (
        <div className="fixed top-14 inset-x-0 z-50 flex justify-center px-4 pointer-events-none">
          <div className={`pointer-events-auto px-3.5 py-2 rounded-lg shadow-lg text-xs border fade-up ${ideNotice.ok ? 'bg-slate-900 text-white border-slate-800' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
            {ideNotice.msg}
          </div>
        </div>
      )}

      {uiFault && (
        <div className="fixed bottom-4 right-4 z-50 max-w-[min(92vw,420px)] rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 shadow-lg text-xs text-amber-900 space-y-2 fade-up">
          <div className="flex items-start gap-2">
            <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1 break-words">{uiFault}</div>
            <button type="button" onClick={() => setUiFault(null)} aria-label={tr('app.ignoreFaultAria')} className="text-amber-600 hover:text-amber-900">
              <X size={13} />
            </button>
          </div>
          {activeThread && !isCurrentRunning && threadRepo && (
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const errText = uiFault
                  setUiFault(null)
                  setView('chat')
                  void sendMessageToThread(activeThread, {
                    text: `前端出现以下报错，请帮我排查并修复（不要影响现有功能）：\n${errText}`,
                    mentionedFiles: [],
                  })
                }}
                className="h-6 px-2.5 rounded-md bg-slate-900 text-white text-[11px] hover:bg-slate-700"
              >
                {tr('app.fixFaultBtn')}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex-1 flex min-h-0 relative overflow-hidden bg-[#F5F6F8]">
        {mobileSidebarOpen && (
          <div
            className="fixed inset-0 z-30 bg-slate-900/25 md:hidden"
            onClick={() => setMobileSidebarOpen(false)}
          />
        )}
        <ErrorBoundary name={tr('app.paneSidebar')} runningCount={runningThreadIds.length} resetKey={activeThread?.id}>
          <ThreadSidebar
            view={view}
            threads={threads}
            repos={repos}
            activeThreadId={activeThread?.id ?? ''}
            runningThreadIds={runningThreadIds}
            skills={skillList}
            activeSkillId={activeSkill?.id ?? ''}
            collapsed={sidebarCollapsed}
            mobileOpen={mobileSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
            onNewThread={createNewThread}
            onNewThreadForRepo={createNewThreadForRepo}
            onRenameRepo={renameRepo}
            onSelectThread={selectThread}
            onDeleteThread={deleteThread}
            onArchiveThread={archiveThread}
            onTogglePinThread={togglePinThread}
            onRenameThread={renameThread}
            onShareThread={(tid) => setShareThreadId(tid)}
            onSelectSkill={(sid) => { setActiveSkillId(sid); setView('skill') }}
            onAddSkill={handleAddSkill}
            onOpenSettings={() => setView('settings')}
            onOpenOnboarding={() => setOnboardingOpen(true)}
            onOpenAbout={() => setAboutOpen(true)}
          />
        </ErrorBoundary>

        <div className="flex-1 flex min-w-0 min-h-0 gap-2 px-1.5 sm:px-2 pt-1.5 pb-2">
          {view === 'chat' && activeThread && (
            <>
              <div className="relative flex flex-1 min-w-0 min-h-0 rounded-2xl bg-white border border-slate-200/85 shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
            {chatFindOpen && (
              <div className="absolute right-4 top-3 z-40 flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 shadow-lg backdrop-blur">
                <Search size={13} className="text-slate-400 shrink-0" />
                <input
                  ref={chatFindInputRef}
                  type="text"
                  value={chatFindQuery}
                  onChange={(e) => {
                    setChatFindQuery(e.target.value)
                    setChatFindIdx(0)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      if (chatFindMatches.length > 0) {
                        setChatFindIdx((i) => (e.shiftKey ? i - 1 : i + 1))
                      }
                    } else if (e.key === 'Escape') {
                      setChatFindOpen(false)
                    }
                  }}
                  placeholder={tr('app.findInThreadPlaceholder')}
                  className="w-44 bg-transparent text-[12px] text-slate-800 placeholder:text-slate-400 outline-none"
                />
                <span className="text-[11px] tabular-nums text-slate-400 min-w-[36px] text-center">
                  {chatFindQuery.trim()
                    ? chatFindMatches.length > 0
                      ? `${(((chatFindIdx % chatFindMatches.length) + chatFindMatches.length) % chatFindMatches.length) + 1}/${chatFindMatches.length}`
                      : '0/0'
                    : ''}
                </span>
                <button
                  type="button"
                  onClick={() => chatFindMatches.length > 0 && setChatFindIdx((i) => i - 1)}
                  disabled={chatFindMatches.length === 0}
                  className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
                  title={tr('app.prevMatch')}
                >
                  <ChevronUp size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => chatFindMatches.length > 0 && setChatFindIdx((i) => i + 1)}
                  disabled={chatFindMatches.length === 0}
                  className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
                  title={tr('app.nextMatch')}
                >
                  <ChevronDown size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setChatFindOpen(false)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  title={tr('app.closeEsc')}
                >
                  <X size={13} />
                </button>
              </div>
            )}
            <ErrorBoundary name={tr('app.paneChat')} runningCount={runningThreadIds.length} resetKey={activeThread.id}>
              <ChatThreadView
                thread={activeThread}
                repo={threadRepo}
                repos={repos}
                settings={settings}
                skills={skillList}
                prefillSkillId={prefillSkillId}
                running={isCurrentRunning}
                liveTraces={runningMap[activeThread.id] ?? []}
                runningCmd={runningCmdMap[activeThread.id] ?? null}
                onKillCommand={(rid) => void killRepoCommand(rid)}
                inspectorOpen={inspectorOpen}
                concurrentConflicts={concurrentConflicts}
                chatFindQuery={chatFindOpen ? chatFindQuery : ''}
                onToggleInspector={toggleInspector}
                onOpenFiles={openFiles}
                onOpenReview={openReview}
                onOpenBrowser={openBrowser}
                onRestoreSnapshot={async () => {
                  if (!activeThread.snapshotRef) return
                  const r = await manageGitSnapshot({
                    path: activeThread.repoPath,
                    action: 'restore',
                    ref: activeThread.snapshotRef.ref,
                  })
                  setIdeNotice({ ok: r.ok, msg: r.message })
                  window.setTimeout(() => setIdeNotice(null), 2800)
                }}
                onSwitchToCodingMode={() => {
                  const lastUser = [...activeThread.messages].reverse().find((m) => m.role === 'user')
                  if (lastUser) {
                    void sendMessageToThread(activeThread, {
                      text: lastUser.content,
                      mentionedFiles: lastUser.mentionedFiles ?? [],
                      forceIntentMode: 'coding',
                    })
                  }
                }}
                onAssignRepo={(rid) => assignThreadRepo(activeThread.id, rid)}
                onToggleWorktreeIsolated={() =>
                  patchThread(activeThread.id, (t) => ({ ...t, worktreeIsolated: !t.worktreeIsolated }))
                }
                onToggleMultiAgent={() =>
                  patchThread(activeThread.id, (t) => ({ ...t, multiAgent: !t.multiAgent }))
                }
                onCompactContext={() => handleCompactContext(activeThread.id)}
                onHandoverNewThread={() => handleHandoverNewThread(activeThread)}
                onForkFromMessage={(msgId) => forkThreadFromMessage(activeThread, msgId)}
                onBranchChanged={(branch, notice, ok = true) => {
                  patchThread(activeThread.id, (t) => ({ ...t, branch }))
                  setRepos((prev) => prev.map((r) => (r.path === activeThread.repoPath ? { ...r, branch } : r)))
                  setIdeNotice({ ok, msg: notice })
                  window.setTimeout(() => setIdeNotice(null), 2800)
                }}
                onChangeWriteMode={(mode) => patchThread(activeThread.id, (t) => ({ ...t, writeMode: mode }))}
                onToggleAlignFirst={() => patchThread(activeThread.id, (t) => ({ ...t, alignFirst: !t.alignFirst }))}
                onSend={(p) => void sendMessageToThread(activeThread, p)}
                onCancel={() => cancelThreadRun(activeThread.id)}
                onResolveCommand={(ok) => void resolvePendingCommand(activeThread, ok)}
                onResolveAlignment={(reply, start) => void resolvePendingAlignment(activeThread, reply, start)}
                onResumeCheckpoint={() => void resumeFromCheckpoint(activeThread)}
                onDiscardCheckpoint={() => patchThread(activeThread.id, (t) => ({ ...t, activeRunCheckpoint: undefined }))}
                onShareThread={() => setShareThreadId(activeThread.id)}
                onArchiveThread={() => archiveThread(activeThread.id, !activeThread.archived)}
                onDeleteThread={() => deleteThread(activeThread.id)}
                onTogglePinThread={() => togglePinThread(activeThread.id)}
                onRenameThread={() => setRenameModal({ id: activeThread.id, title: activeThread.title || '新对话' })}
                onRetryLast={() => retryLastTurn(activeThread)}
                quoteSeed={quoteSeed}
                handoverSeed={handoverSeed}
                mentionSeed={mentionSeed}
                onClearPrefillSkill={() => setPrefillSkillId('')}
                onChangeCodingRoute={(patch) =>
                  setSettings((s) => ({
                    ...s,
                    routes: {
                      ...s.routes,
                      coding: { ...s.routes.coding, ...patch },
                    },
                  }))
                }
                onOpenSettings={() => setView('settings')}
                onOpenOnboarding={() => setOnboardingOpen(true)}
              />
            </ErrorBoundary>
              </div>
            {inspectorOpen && (
              <>
                <div
                  className="fixed inset-0 z-30 bg-slate-900/20 lg:hidden"
                  onClick={() => {
                    if (inspectorTab === 'review' && activeThread.files.length > 0 && !activeThread.applied) return
                    closeInspector()
                  }}
                />
                <ErrorBoundary name={tr('app.paneReview')} runningCount={runningThreadIds.length} resetKey={activeThread.id}>
                  <ChangesInspector
                    thread={activeThread}
                    settings={settings}
                    activeTab={inspectorTab}
                    onChangeTab={(tab) => patchThread(activeThread.id, (t) => ({ ...t, reviewTab: tab, reviewOpen: true }))}
                    onNotice={(msg, ok = true) => {
                      setIdeNotice({ ok, msg })
                      window.setTimeout(() => setIdeNotice(null), 2600)
                    }}
                    onMentionFile={(file) => setMentionSeed({ id: Date.now(), file })}
                    fontSize={settings.fontSize}
                    ideName={settings.ide}
                    hasGit={Boolean(threadRepo?.hasGit)}
                    concurrentConflicts={concurrentConflicts}
                    conflictFiles={conflictFiles}
                    onClose={closeInspector}
                    onOpenIde={(file, line) => void handleOpenIde(activeThread.repoPath, file, line)}
                    onToggleFile={toggleThreadFile}
                    onSandbox={() => void runThreadSandbox()}
                    onApprove={() => void approveThreadChanges(false)}
                    onForceApprove={() => void approveThreadChanges(true)}
                    onSmartMerge={() => void smartMergeConflicts()}
                    mergingConflict={mergingConflict}
                    onRollback={() => void rollbackThreadChanges()}
                    onDiscard={discardThreadChanges}
                    onCommit={commitThreadChanges}
                    onGoRepoSettings={() => setView('settings')}
                  />
                </ErrorBoundary>
              </>
            )}
            </>
          )}

          {view === 'skill' && activeSkill && (
            <div className="flex-1 flex min-w-0 min-h-0 rounded-2xl bg-white border border-slate-200/85 shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
              <ErrorBoundary name={tr('app.paneSkill')} runningCount={runningThreadIds.length} resetKey={activeSkill.id}>
            <SkillView
              skill={activeSkill}
              securityLevel={settings.securityLevel}
              savedAt={savedAt}
              hasRepo={Boolean(activeRepo)}
              modelReady={codingModelReady}
              onUpdate={updateSkill}
              onDelete={deleteSkill}
              onUseSkill={(sk) => {
                setPrefillSkillId(sk.id)
                createNewThread()
              }}
              onTestCommand={testSkillCommand}
              onRefineWithAi={refineSkillWithAi}
            />
              </ErrorBoundary>
            </div>
          )}

          {view === 'settings' && (
            <div className="flex-1 flex min-w-0 min-h-0 rounded-2xl bg-white border border-slate-200/85 shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
              <ErrorBoundary name={tr('app.paneSettings')} runningCount={runningThreadIds.length}>
            <SettingsView
              settings={settings}
              skills={skillList}
              savedAt={savedAt}
              onSaveNow={persistNow}
              onResetAll={resetAll}
              onChange={(p) => setSettings((s) => ({ ...s, ...(typeof p === 'function' ? p(s) : p) }))}
              onUpdateSkills={setSkillList}
              repos={repos}
              onRemoveRepo={removeRepo}
              onOpenOnboarding={() => setOnboardingOpen(true)}
              onClose={() => setView('chat')}
            />
              </ErrorBoundary>
            </div>
          )}
        </div>
      </div>

      {shareThreadId && (() => {
        const target = threads.find((t) => t.id === shareThreadId)
        return target ? <ShareThreadModal thread={target} onClose={() => setShareThreadId(null)} /> : null
      })()}
      {globalSearchOpen && (
        <GlobalSearchModal
          threads={threads}
          onClose={() => setGlobalSearchOpen(false)}
          onSelectResult={(tid, msgId) => {
            selectThread(tid)
            if (msgId) {
              window.setTimeout(() => {
                document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              }, 80)
            }
          }}
        />
      )}
      {shortcutsOpen && (
        <ShortcutsModal
          shortcuts={settings.shortcuts}
          onClose={() => setShortcutsOpen(false)}
          onOpenSettingsShortcuts={() => setView('settings')}
        />
      )}
      {aboutOpen && (
        <AboutModal
          repos={repos}
          settings={settings}
          threadCount={threads.length}
          onClose={() => setAboutOpen(false)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      )}

      {renameModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/25 flex items-center justify-center p-4" onMouseDown={() => setRenameModal(null)}>
          <div className="w-[min(92vw,380px)] rounded-2xl border border-slate-200 bg-white shadow-2xl p-4 space-y-3 fade-up" onMouseDown={(e) => e.stopPropagation()}>
            <div className="text-sm font-semibold text-slate-900">{tr('app.renameThreadTitle')}</div>
            <input
              autoFocus
              value={renameModal.title}
              onChange={(e) => setRenameModal({ ...renameModal, title: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  renameThread(renameModal.id, renameModal.title)
                  setRenameModal(null)
                } else if (e.key === 'Escape') {
                  setRenameModal(null)
                }
              }}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900 outline-none focus:border-slate-900"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRenameModal(null)} className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50">
                {tr('app.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  renameThread(renameModal.id, renameModal.title)
                  setRenameModal(null)
                }}
                className="h-8 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700"
              >
                {tr('app.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}

      <OnboardingModal
        open={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        defaultLevel={settings.securityLevel}
        onComplete={completeOnboarding}
      />

      <NotificationsDrawer
        open={notifyOpen}
        onClose={() => setNotifyOpen(false)}
        notifications={notifications}
        onMarkRead={(id) => setNotifications((n) => n.map((x) => (x.id === id ? { ...x, unread: false } : x)))}
        onMarkAllRead={() => setNotifications((n) => n.map((x) => ({ ...x, unread: false })))}
        onJumpTask={(id) => {
          if (threads.some((t) => t.id === id)) {
            selectThread(id)
          }
        }}
        onFixFromAlert={startFixFromNotification}
        globalAudit={globalAudit}
      />
    </div>
    </I18nProvider>
  )
}
