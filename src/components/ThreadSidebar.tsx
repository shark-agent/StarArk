import { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileDiff,
  FolderGit2,
  FolderPlus,
  Info,
  Layers,
  List,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Package,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import type { AgentThread, RepoItem, Skill, ViewMode } from '../types/agent'
import { formatShortcutLabel } from '../utils/shortcuts'
import { Tooltip } from './ui/Tooltip'

interface Props {
  view: ViewMode
  threads: AgentThread[]
  repos: RepoItem[]
  activeThreadId: string
  runningThreadIds: string[]
  skills: Skill[]
  activeSkillId: string
  collapsed?: boolean
  mobileOpen?: boolean
  onCloseMobile?: () => void
  onNewThread: () => void
  onNewThreadForRepo: (repoId: string) => void
  onRenameRepo?: (repoId: string, name: string) => void
  onSelectThread: (id: string) => void
  onDeleteThread: (id: string) => void
  onArchiveThread: (id: string, archived: boolean) => void
  onTogglePinThread: (id: string) => void
  onRenameThread: (id: string, title: string) => void
  onShareThread: (id: string) => void
  onSelectSkill: (id: string) => void
  onAddSkill: () => void
  onOpenSettings: () => void
  onOpenOnboarding: () => void
  onOpenAbout?: () => void
}

const skIcon = { ci: Terminal, shield: ShieldCheck, zap: Zap, pkg: Package }

export default function ThreadSidebar({
  view,
  threads,
  repos,
  activeThreadId,
  runningThreadIds,
  skills,
  activeSkillId,
  collapsed,
  mobileOpen,
  onCloseMobile,
  onNewThread,
  onNewThreadForRepo,
  onRenameRepo,
  onSelectThread,
  onDeleteThread,
  onArchiveThread,
  onTogglePinThread,
  onRenameThread,
  onShareThread,
  onSelectSkill,
  onAddSkill,
  onOpenSettings,
  onOpenOnboarding,
  onOpenAbout,
}: Props) {
  const [filter, setFilter] = useState<'all' | 'running' | 'pending' | 'archived'>('all')
  const [threadQuery, setThreadQuery] = useState('')
  const [groupByRepo, setGroupByRepo] = useState<boolean>(true)
  const [collapsedRepos, setCollapsedRepos] = useState<Record<string, boolean>>({})
  const [skillsExpanded, setSkillsExpanded] = useState(false)
  const [skillSearchOpen, setSkillSearchOpen] = useState(false)
  const [sq, setSq] = useState('')
  const [menuThreadId, setMenuThreadId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const renameInputRef = useRef<HTMLInputElement>(null)
  const [renamingRepoId, setRenamingRepoId] = useState<string | null>(null)
  const [repoRenameText, setRepoRenameText] = useState('')

  useEffect(() => {
    if (!menuThreadId) return
    const close = () => setMenuThreadId(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menuThreadId])

  useEffect(() => {
    if (renamingId) renameInputRef.current?.focus()
  }, [renamingId])

  const activeThreads = threads.filter((t) => !t.archived)
  const archivedThreads = threads.filter((t) => Boolean(t.archived))
  const runningCount = runningThreadIds.filter((id) => activeThreads.some((t) => t.id === id)).length
  const pendingCount = activeThreads.filter((t) => !runningThreadIds.includes(t.id) && !t.applied && t.files.length > 0).length

  const tq = threadQuery.trim().toLowerCase()
  const visibleThreads = (filter === 'archived'
    ? archivedThreads
    : activeThreads.filter((t) => {
        if (filter === 'running') return runningThreadIds.includes(t.id)
        if (filter === 'pending') return !runningThreadIds.includes(t.id) && !t.applied && t.files.length > 0
        return true
      })
  )
    .filter((t) => !tq || (t.title || '').toLowerCase().includes(tq) || (t.repoName || '').toLowerCase().includes(tq))
    .slice()
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))

  const filteredSkills = skills.filter((s) => s.name.toLowerCase().includes(sq.toLowerCase()))

  const commitRename = (id: string) => {
    const trimmed = renameText.trim()
    if (trimmed) onRenameThread(id, trimmed)
    setRenamingId(null)
  }

  const renderThreadCard = (t: AgentThread, hideRepoName = false) => {
    const isRunning = runningThreadIds.includes(t.id)
    const isPending = !isRunning && !t.applied && t.files.length > 0
    const isApplied = !isRunning && t.applied && t.files.length > 0
    const active = view === 'chat' && t.id === activeThreadId
    const menuOpen = menuThreadId === t.id

    return (
      <div
        key={t.id}
        data-thread-id={t.id}
        className={`group relative rounded-lg transition ${
          active
            ? 'bg-white text-[#4268E8] shadow-xs ring-1 ring-slate-200/70'
            : 'hover:bg-white/60'
        }`}
      >
        {renamingId === t.id ? (
          <div className="px-2 py-1">
            <input
              ref={renameInputRef}
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              onBlur={() => commitRename(t.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename(t.id)
                if (e.key === 'Escape') setRenamingId(null)
              }}
              className="w-full h-6 px-1.5 rounded border border-slate-400 bg-white text-xs text-slate-900 outline-none"
            />
          </div>
        ) : (
          <button
            onClick={() => { onSelectThread(t.id); onCloseMobile?.() }}
            className={`w-full text-left px-2 py-1.5 flex items-center gap-1.5 min-w-0 ${menuOpen ? 'pr-14' : 'group-hover:pr-14'}`}
          >
            {isRunning ? (
              <Loader2 size={13} className="animate-spin text-[#4268E8] shrink-0" />
            ) : t.pinned ? (
              <Pin size={12} className="text-[#4268E8] shrink-0" />
            ) : isPending ? (
              <FileDiff size={13} className="text-amber-600 shrink-0" />
            ) : isApplied ? (
              <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
            ) : (
              <MessageSquare size={13} className={active ? 'text-[#4268E8] shrink-0' : 'text-slate-400 shrink-0'} />
            )}
            <span className={`text-[12.5px] truncate flex-1 min-w-0 ${active ? 'font-semibold text-[#4268E8]' : 'font-medium text-slate-700'}`}>
              {t.title || '新对话'}
            </span>
            {!hideRepoName && t.repoName && (
              <span className={`text-[10px] font-mono text-slate-400 shrink-0 max-w-[54px] truncate ${menuOpen ? 'hidden' : 'group-hover:hidden'}`}>
                {t.repoName}
              </span>
            )}
            {t.worktreeIsolated === false && !t.worktreePath && (
              <span className={`text-[9px] font-mono px-1 rounded bg-slate-100 text-slate-500 border border-slate-200 shrink-0 ${menuOpen ? 'hidden' : 'group-hover:hidden'}`}>
                直写
              </span>
            )}
            <span className={`text-[10px] font-mono text-slate-400 shrink-0 ${menuOpen ? 'hidden' : 'group-hover:hidden'}`}>
              {t.updatedAt.slice(0, 5)}
            </span>
          </button>
        )}

        <div
          className={`absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5 rounded-lg bg-white/95 border border-slate-200/80 shadow-sm p-0.5 transition-opacity ${
            menuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto'
          }`}
        >
          <Tooltip content="更多操作 (置顶/分享/归档/删除)">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setMenuThreadId(menuOpen ? null : t.id)
              }}
              aria-label="对话更多操作"
              className="w-5 h-5 grid place-items-center rounded-md text-slate-600 hover:text-slate-950 hover:bg-slate-100 transition-colors"
            >
              <MoreHorizontal size={13} />
            </button>
          </Tooltip>
          <Tooltip content="删除对话">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onDeleteThread(t.id)
              }}
              aria-label="移除对话"
              className="w-5 h-5 grid place-items-center rounded-md text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition-colors"
            >
              <X size={13} />
            </button>
          </Tooltip>
        </div>

        {menuOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute right-1.5 top-8 z-30 w-40 rounded-xl border border-slate-200 bg-white shadow-xl p-1 text-xs text-slate-700 fade-up"
          >
            <button
              type="button"
              onClick={() => { onTogglePinThread(t.id); setMenuThreadId(null) }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
            >
              {t.pinned ? <PinOff size={12} /> : <Pin size={12} />}
              <span>{t.pinned ? '取消置顶' : '置顶对话'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setRenameText(t.title || '新对话')
                setRenamingId(t.id)
                setMenuThreadId(null)
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
            >
              <Pencil size={12} />
              <span>重命名</span>
            </button>
            <button
              type="button"
              onClick={() => { onShareThread(t.id); setMenuThreadId(null) }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
            >
              <Share2 size={12} />
              <span>分享 / 导出</span>
            </button>
            <button
              type="button"
              onClick={() => { onArchiveThread(t.id, !t.archived); setMenuThreadId(null) }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
            >
              {t.archived ? <ArchiveRestore size={12} /> : <Archive size={12} />}
              <span>{t.archived ? '取消归档' : '归档对话'}</span>
            </button>
            <div className="my-1 border-t border-slate-100" />
            <button
              type="button"
              onClick={() => { onDeleteThread(t.id); setMenuThreadId(null) }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-rose-50 text-rose-600 text-left"
            >
              <Trash2 size={12} />
              <span>删除对话</span>
            </button>
          </div>
        )}
      </div>
    )
  }

  const normPath = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const useGrouped = groupByRepo && filter !== 'archived' && repos.length >= 1
  const pinnedThreads = filter !== 'archived' ? visibleThreads.filter((t) => Boolean(t.pinned)) : []
  const unpinnedThreads = useGrouped ? visibleThreads.filter((t) => !t.pinned) : visibleThreads
  const repoGroups = repos.map((r) => ({
    repo: r,
    items: unpinnedThreads.filter((t) => normPath(t.repoPath) === normPath(r.path)),
  }))
  const unmatchedThreads = unpinnedThreads.filter((t) => !repos.some((r) => normPath(r.path) === normPath(t.repoPath)))

  const toggleRepoCollapse = (repoId: string) => {
    setCollapsedRepos((prev) => ({ ...prev, [repoId]: !prev[repoId] }))
  }

  const [sidebarWidth, setSidebarWidth] = useState<number | null>(() => {
    try {
      const v = Number(localStorage.getItem('starark_sidebar_width'))
      return Number.isFinite(v) && v >= 200 ? v : null
    } catch {
      return null
    }
  })

  const startSidebarResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const asideEl = (e.currentTarget as HTMLElement).parentElement
    const startW = asideEl ? asideEl.getBoundingClientRect().width : sidebarWidth ?? 244
    let latest = Math.round(startW)
    let rafId: number | null = null
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    const onMove = (mv: MouseEvent) => {
      latest = Math.round(Math.min(400, Math.max(200, startW + (mv.clientX - startX))))
      if (asideEl && rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null
          asideEl.style.width = `${latest}px`
        })
      }
    }
    const onUp = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      setSidebarWidth(latest)
      try {
        localStorage.setItem('starark_sidebar_width', String(latest))
      } catch { /* ignore */ }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <aside
      style={!mobileOpen && sidebarWidth ? { width: `${sidebarWidth}px` } : undefined}
      className={`${
        mobileOpen
          ? 'fixed inset-y-0 left-0 z-40 flex shadow-2xl w-[264px]'
          : collapsed
            ? 'hidden'
            : sidebarWidth
              ? 'hidden md:flex md:relative'
              : 'hidden md:flex md:relative md:w-[228px] lg:w-[244px]'
      } shrink-0 bg-[#F5F6F8] flex-col`}
    >
      {!mobileOpen && !collapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调整左侧栏宽度"
          onMouseDown={startSidebarResize}
          onDoubleClick={() => {
            setSidebarWidth(null)
            try {
              localStorage.removeItem('starark_sidebar_width')
            } catch { /* ignore */ }
          }}
          className="hidden md:flex justify-center items-stretch absolute inset-y-4 -right-1 translate-x-1/2 w-2.5 cursor-col-resize z-20 group"
        >
          <div className="w-[2px] h-full rounded-full bg-transparent group-hover:bg-blue-500/60 transition-colors" />
        </div>
      )}
      <div className="px-3 pt-3 pb-2 space-y-2">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => { onNewThread(); onCloseMobile?.() }}
            className="flex-1 h-9 px-3 rounded-lg bg-[#4268E8] text-white text-[13px] font-medium hover:bg-[#3557D0] flex items-center justify-center gap-2 shadow-sm transition"
          >
            <Plus size={15} />
            <span>新建对话</span>
          </button>
          {mobileOpen && onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="收起侧栏"
              className="md:hidden h-9 w-9 rounded-lg border border-slate-200 bg-white text-slate-500 grid place-items-center"
            >
              <X size={15} />
            </button>
          )}
        </div>

        <div className="relative flex items-center">
          <Search size={13} className="absolute left-2.5 text-slate-400 pointer-events-none" />
          <input
            value={threadQuery}
            onChange={(e) => setThreadQuery(e.target.value)}
            placeholder="搜索项目或任务"
            className="w-full h-8 pl-8 pr-7 rounded-lg border border-slate-200/80 bg-white/90 focus:bg-white focus:border-[#4268E8] text-[12px] text-slate-700 placeholder:text-slate-400 outline-none transition"
          />
          {threadQuery ? (
            <button
              type="button"
              onClick={() => setThreadQuery('')}
              aria-label="清空搜索"
              className="absolute right-2 text-slate-400 hover:text-slate-600"
            >
              <X size={12} />
            </button>
          ) : (
            <span className="absolute right-2.5 text-[10px] text-slate-400 font-mono pointer-events-none">{formatShortcutLabel('Mod+F')}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex-1 min-w-0 grid grid-cols-4 rounded-lg bg-[#EAECEF] p-0.5 text-[11px] font-medium">
            <button
              onClick={() => setFilter('all')}
              className={`h-6 rounded-md transition whitespace-nowrap ${filter === 'all' ? 'bg-white text-slate-900 font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
            >
              全部{activeThreads.length > 0 ? ` ${activeThreads.length}` : ''}
            </button>
            <button
              onClick={() => setFilter('running')}
              className={`h-6 rounded-md transition whitespace-nowrap ${filter === 'running' ? 'bg-white text-[#4268E8] font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
            >
              运行{runningCount > 0 ? ` ${runningCount}` : ''}
            </button>
            <button
              onClick={() => setFilter('pending')}
              className={`h-6 rounded-md transition whitespace-nowrap ${filter === 'pending' ? 'bg-white text-amber-700 font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
            >
              待改{pendingCount > 0 ? ` ${pendingCount}` : ''}
            </button>
            <button
              onClick={() => setFilter('archived')}
              className={`h-6 rounded-md transition whitespace-nowrap ${filter === 'archived' ? 'bg-white text-slate-900 font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
            >
              归档{archivedThreads.length > 0 ? ` ${archivedThreads.length}` : ''}
            </button>
          </div>
          {filter !== 'archived' && repos.length > 0 && (
            <Tooltip content={groupByRepo ? '当前：按项目分组（点击切换为时间序）' : '当前：按时间平铺（点击切换为按项目分组）'}>
              <button
                type="button"
                onClick={() => setGroupByRepo((v) => !v)}
                aria-label={groupByRepo ? '切换为按时间平铺列表' : '切换为按项目分组'}
                className={`h-7 w-7 shrink-0 grid place-items-center rounded-lg border transition-colors ${
                  groupByRepo
                    ? 'border-slate-200/90 bg-white text-slate-700 hover:text-slate-950 shadow-xs'
                    : 'border-slate-200/80 bg-[#F6F7F9] text-slate-500 hover:bg-white hover:text-slate-900'
                }`}
              >
                {groupByRepo ? <Layers size={13} /> : <List size={13} />}
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      <div className="px-3 flex-1 overflow-y-auto space-y-4 pb-3">
        <div>
          {useGrouped ? (
            <div className="space-y-2.5">
              {pinnedThreads.length > 0 && (
                <div className="space-y-0.5 pb-1.5 border-b border-slate-200/70">
                  <div className="px-1 py-0.5 flex items-center gap-1 text-[10.5px] font-semibold text-amber-700">
                    <Pin size={10} />
                    <span>已置顶</span>
                    <span className="text-[10px] font-normal text-slate-400">({pinnedThreads.length})</span>
                  </div>
                  <div className="space-y-0.5">{pinnedThreads.map((t) => renderThreadCard(t, false))}</div>
                </div>
              )}
              {repoGroups.map(({ repo, items }) => {
                const isRepoCollapsed = Boolean(collapsedRepos[repo.id])
                const isRenamingRepo = renamingRepoId === repo.id
                return (
                  <div key={repo.id} className="space-y-0.5">
                    <div className="group/repo flex items-center justify-between gap-1 min-h-[32px] px-1.5 rounded-lg hover:bg-slate-200/60 text-[12px] font-semibold text-slate-600 transition-colors">
                      {isRenamingRepo ? (
                        <input
                          autoFocus
                          value={repoRenameText}
                          onChange={(e) => setRepoRenameText(e.target.value)}
                          onBlur={() => {
                            const next = repoRenameText.trim()
                            if (next && onRenameRepo) onRenameRepo(repo.id, next)
                            setRenamingRepoId(null)
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              const next = repoRenameText.trim()
                              if (next && onRenameRepo) onRenameRepo(repo.id, next)
                              setRenamingRepoId(null)
                            } else if (e.key === 'Escape') {
                              setRenamingRepoId(null)
                            }
                          }}
                          className="flex-1 min-w-0 h-6 px-1.5 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900 outline-none"
                        />
                      ) : (
                        <Tooltip content={`${repo.name} · ${repo.path}`} side="top" className="flex-1 min-w-0">
                          <button
                            type="button"
                            onClick={() => toggleRepoCollapse(repo.id)}
                            className="w-full min-h-[32px] py-1.5 px-0.5 inline-flex items-center gap-1.5 min-w-0 text-left"
                          >
                            {isRepoCollapsed ? <ChevronRight size={13} className="text-slate-400 shrink-0" /> : <ChevronDown size={13} className="text-slate-400 shrink-0" />}
                            <FolderGit2 size={13} className="text-slate-400 shrink-0" />
                            <span className="truncate font-mono">{repo.name}</span>
                            <span className="text-[11px] font-normal text-slate-400 shrink-0">({items.length})</span>
                          </button>
                        </Tooltip>
                      )}
                      <div className="flex items-center gap-0.5 shrink-0">
                        {onRenameRepo && !isRenamingRepo && (
                          <Tooltip content="自定义项目显示名称" side="top">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingRepoId(repo.id)
                                setRepoRenameText(repo.name)
                              }}
                              aria-label={`重命名 ${repo.name}`}
                              className="opacity-0 group-hover/repo:opacity-100 w-6 h-6 grid place-items-center rounded-md hover:bg-slate-200/80 text-slate-400 hover:text-slate-900 transition-opacity"
                            >
                              <Pencil size={11} />
                            </button>
                          </Tooltip>
                        )}
                        <Tooltip content={`在 ${repo.name} 中新建对话`} side="top">
                          <button
                            type="button"
                            onClick={() => { onNewThreadForRepo(repo.id); onCloseMobile?.() }}
                            aria-label={`在 ${repo.name} 中新建对话`}
                            className="w-6 h-6 grid place-items-center rounded-md hover:bg-slate-200/80 text-slate-500 hover:text-slate-900 shrink-0"
                          >
                            <Plus size={13} />
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                    {!isRepoCollapsed && (
                      items.length === 0 ? (
                        <div className="px-2 py-1.5 text-[10.5px] text-slate-400">
                          点项目右侧 + 为 {repo.name} 开新对话
                        </div>
                      ) : (
                        <div className="space-y-0.5 pl-1">{items.map((t) => renderThreadCard(t, true))}</div>
                      )
                    )}
                  </div>
                )
              })}
              {unmatchedThreads.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-1 text-[10.5px] font-semibold text-slate-500">其他项目</div>
                  <div className="space-y-0.5">{unmatchedThreads.map((t) => renderThreadCard(t, false))}</div>
                </div>
              )}
            </div>
          ) : visibleThreads.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 bg-white/50 px-3 py-4 text-center text-[11px] text-slate-400">
              {filter === 'running'
                ? '暂无运行中对话'
                : filter === 'pending'
                  ? '暂无待确认变更'
                  : filter === 'archived'
                    ? '暂无已归档对话'
                    : '点击上方新建对话开始'}
            </div>
          ) : (
            <div className="space-y-1">{visibleThreads.map((t) => renderThreadCard(t, false))}</div>
          )}
        </div>

        <div className="pt-2">
          <div className="flex items-center px-1 py-1 text-[12px] font-semibold text-slate-600">
            <button
              type="button"
              onClick={() => setSkillsExpanded((v) => !v)}
              className="inline-flex items-center gap-1.5 min-w-0 flex-1 text-left hover:text-slate-900"
            >
              {skillsExpanded ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
              <Zap size={13} className="text-[#4268E8] shrink-0" />
              <span>技能模板</span>
              <span className="text-[11px] font-normal text-slate-400">({skills.length})</span>
            </button>
            {skillsExpanded && (
              <button onClick={() => { setSkillSearchOpen((v) => !v); setSq('') }} aria-label="搜索技能" className="text-slate-400 hover:text-slate-700 p-0.5">
                <Search size={12} />
              </button>
            )}
            <Tooltip content="新建技能模板">
              <button onClick={() => { onAddSkill(); onCloseMobile?.() }} aria-label="新建技能模板" className="ml-1 text-slate-400 hover:text-slate-700 p-0.5">
                <Plus size={13} />
              </button>
            </Tooltip>
          </div>
          {skillsExpanded && (
            <>
              {skillSearchOpen && (
                <input
                  value={sq}
                  onChange={(e) => setSq(e.target.value)}
                  placeholder="筛选技能..."
                  className="w-full h-7 mb-1.5 px-2 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-slate-900"
                />
              )}
              <div className="space-y-0.5 mt-1">
                {filteredSkills.map((s) => {
                  const Ic = skIcon[s.icon]
                  const active = view === 'skill' && s.id === activeSkillId
                  return (
                    <button
                      key={s.id}
                      onClick={() => { onSelectSkill(s.id); onCloseMobile?.() }}
                      className={`w-full text-left flex items-center gap-2 px-2 py-1.5 rounded-lg transition ${
                        active ? 'bg-[#EEF2FF] text-[#4268E8] ring-1 ring-[#C7D2FE]/80' : 'hover:bg-slate-100/80'
                      }`}
                    >
                      <Ic size={14} className={active ? 'text-[#4268E8] shrink-0' : 'text-slate-500 shrink-0'} />
                      <span className={`text-[12.5px] font-medium truncate flex-1 ${active ? 'text-[#4268E8]' : 'text-slate-700'}`}>{s.name}</span>
                      {!s.enabled && <span className="text-[9px] text-slate-400 border border-slate-200 rounded px-1">停用</span>}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="h-11 shrink-0 px-2.5 flex items-center justify-between gap-1 bg-[#F5F6F8]">
        <Tooltip content="模型与安全设置" side="top" shortcut={formatShortcutLabel('Mod+,')}>
          <button
            type="button"
            onClick={() => { onOpenSettings(); onCloseMobile?.() }}
            className={`flex items-center gap-2 min-w-0 px-2 py-1.5 rounded-lg text-[12.5px] font-medium transition text-left ${
              view === 'settings' ? 'bg-[#EEF2FF] text-[#4268E8]' : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100/80'
            }`}
          >
            <Settings size={14} className={view === 'settings' ? 'text-[#4268E8] shrink-0' : 'text-slate-500 shrink-0'} />
            <span className="truncate">设置中心</span>
          </button>
        </Tooltip>
        <div className="flex items-center gap-0.5 shrink-0">
          <Tooltip content="接入本地项目" side="top">
            <button
              type="button"
              onClick={() => { onOpenOnboarding(); onCloseMobile?.() }}
              aria-label="接入本地项目"
              className="w-7 h-7 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100/80 grid place-items-center transition"
            >
              <FolderPlus size={14} />
            </button>
          </Tooltip>
          {onOpenAbout && (
            <Tooltip content="关于 StarArk" side="top">
              <button
                type="button"
                onClick={() => { onOpenAbout(); onCloseMobile?.() }}
                aria-label="关于 StarArk"
                className="w-7 h-7 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100/80 grid place-items-center transition"
              >
                <Info size={14} />
              </button>
            </Tooltip>
          )}
        </div>
      </div>
    </aside>
  )
}