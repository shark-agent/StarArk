import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Search,
  Bell,
  Command,
  Play,
  Check,
  Code2,
  MessageSquarePlus,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
  Settings,
  FolderPlus,
  FolderGit2,
  Zap,
  Menu,
  Minus,
  Square,
  X,
} from 'lucide-react'
import type { AgentThread, RepoItem, Skill, ViewMode } from '../types/agent'
import { formatShortcutLabel } from '../utils/shortcuts'
import StatusBadge, { type TaskStatus } from './StatusBadge'
import { KbdK } from './ui/Controls'
import { StarArkLogo } from './ui/StarArkLogo'
import { Tooltip } from './ui/Tooltip'
import { getSkillDisplayName, useI18n } from '../i18n'

interface Props {
  view: ViewMode
  activeThread?: AgentThread
  activeSkill?: Skill
  status: TaskStatus
  threads: AgentThread[]
  skills: Skill[]
  repos: RepoItem[]
  activeRepoId: string
  onPickRepo: (id: string) => void
  onOpenOnboarding: () => void
  open: boolean
  setOpen: (v: boolean) => void
  onNewThread: () => void
  onPickThread: (threadId: string) => void
  onPickSkill: (skillId: string) => void
  onNavigate: (v: ViewMode) => void
  onRunTests: () => void
  onApprove: () => void
  unreadCount: number
  onOpenNotify: () => void
  ideName: string
  watchActive: boolean
  onToggleWatch: () => void
  onOpenIde?: (file: string, line: number) => void
  onToggleMobileSidebar?: () => void
  sidebarCollapsed?: boolean
  onToggleSidebar?: () => void
  onOpenGlobalSearch?: () => void
}

type WinAction = 'close' | 'minimize' | 'toggleMaximize' | 'startDragging'
const isTauriEnv = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
const isMacOs = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)

async function winCtl(a: WinAction) {
  if (!isTauriEnv) return
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  void getCurrentWindow()[a]()
}

function handleTopBarMouseDown(e: React.MouseEvent<HTMLElement>) {
  if (!isTauriEnv || e.button !== 0 || e.detail > 1) return
  const target = e.target as HTMLElement | null
  if (target?.closest('button, input, a, select, [role="button"]')) return
  void winCtl('startDragging')
}

function handleTopBarDoubleClick(e: React.MouseEvent<HTMLElement>) {
  if (!isTauriEnv) return
  const target = e.target as HTMLElement | null
  if (target?.closest('button, input, a, select, [role="button"]')) return
  void winCtl('toggleMaximize')
}

export default function TopBar({
  view,
  activeThread,
  activeSkill,
  status,
  threads,
  skills,
  repos,
  activeRepoId: _activeRepoId,
  onPickRepo,
  onOpenOnboarding,
  open,
  setOpen,
  onNewThread,
  onPickThread,
  onPickSkill,
  onNavigate,
  onRunTests,
  onApprove,
  unreadCount,
  onOpenNotify,
  ideName,
  watchActive: _watchActive,
  onToggleWatch: _onToggleWatch,
  onOpenIde,
  onToggleMobileSidebar,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenGlobalSearch,
}: Props) {
  const { t } = useI18n()
  const [q, setQ] = useState('')
  const [toast, setToast] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen(!open)
      } else if (e.key === 'Escape') {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, setOpen])

  useEffect(() => {
    if (open) {
      setQ('')
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [open])

  const pop = (msg: string) => {
    setOpen(false)
    setToast(msg)
    setTimeout(() => setToast(''), 2200)
  }

  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase())

  const quickActions = [
    {
      label: t('topbar.cmdNewThread'),
      kbd: formatShortcutLabel('Mod+N'),
      icon: <MessageSquarePlus size={14} className="text-slate-700" />,
      act: () => { onNewThread(); setOpen(false) },
    },
    ...(view === 'chat' && activeThread && activeThread.files[0]
      ? [
          ...(!activeThread.applied
            ? [
                {
                  label: t('topbar.cmdSandbox'),
                  kbd: formatShortcutLabel('Mod+Shift+T'),
                  icon: <Play size={14} className="text-blue-600" />,
                  act: () => { onRunTests(); pop(t('topbar.cmdSandboxPop')) },
                },
                {
                  label: t('topbar.cmdApprove'),
                  kbd: formatShortcutLabel('Mod+Enter'),
                  icon: <Check size={14} className="text-emerald-600" />,
                  act: () => { onApprove(); pop(t('topbar.cmdApprovePop')) },
                },
              ]
            : []),
          {
            label: t('topbar.cmdOpenIde', { ide: ideName, file: activeThread.files[0].file, line: activeThread.files[0].startLine }),
            kbd: formatShortcutLabel('Mod+O'),
            icon: <Code2 size={14} className="text-slate-500" />,
            act: () => { onOpenIde?.(activeThread.files[0].file, activeThread.files[0].startLine); pop(t('topbar.cmdOpenIdePop', { ide: ideName })) },
          },
        ]
      : []),
  ].filter((x) => match(x.label))

  const threadCmds = threads
    .slice(0, 6)
    .filter((t) => match(t.title) || match(t.repoName))
    .map((th) => ({
      label: `${th.title || t('sidebar.newThreadTitle')} (${th.repoName || t('topbar.unselectedRepo')})`,
      icon: <MessageSquare size={14} className="text-blue-600" />,
      act: () => { onPickThread(th.id); setOpen(false) },
    }))

  const skillCmds = skills
    .filter((s) => match(s.name) || match(getSkillDisplayName(s, t)) || match(s.desc))
    .map((s) => ({
      label: t('topbar.cmdSkill', { name: getSkillDisplayName(s, t) }),
      icon: <Zap size={14} className="text-amber-500" />,
      act: () => { onPickSkill(s.id); setOpen(false) },
    }))

  const navCmds = [
    ...(onOpenGlobalSearch
      ? [{ label: t('topbar.cmdGlobalSearch'), icon: <Search size={14} />, act: () => { setOpen(false); onOpenGlobalSearch() } }]
      : []),
    { label: t('topbar.cmdSettings'), icon: <Settings size={14} />, act: () => { onNavigate('settings'); setOpen(false) } },
    { label: t('topbar.cmdConnectRepo'), icon: <FolderPlus size={14} />, act: () => { setOpen(false); onOpenOnboarding() } },
    ...repos.map((r) => ({
      label: t('topbar.cmdSwitchRepo', { name: r.name, branch: r.branch }),
      icon: <FolderGit2 size={14} />,
      act: () => { onPickRepo(r.id); pop(t('topbar.cmdSwitchRepoPop', { name: r.name })) },
    })),
  ].filter((x) => match(x.label))

  const firstAct = quickActions[0]?.act ?? threadCmds[0]?.act ?? skillCmds[0]?.act ?? navCmds[0]?.act

  return (
    <header className="shrink-0 bg-[#F5F6F8] relative z-30">
      <div
        data-tauri-drag-region
        onMouseDown={handleTopBarMouseDown}
        onDoubleClick={handleTopBarDoubleClick}
        className="h-11 flex items-center px-3 sm:px-4 gap-2.5 relative select-none"
      >
        <div data-tauri-drag-region className="flex items-center gap-2 min-w-0 flex-1">
          {isTauriEnv && isMacOs && (
            <div className="flex gap-1.5 shrink-0 mr-0.5">
              <button aria-label={t('topbar.close')} onClick={() => winCtl('close')} className="w-2.5 h-2.5 rounded-full bg-[#FF5F57] border border-[#E0443E]" />
              <button aria-label={t('topbar.minimize')} onClick={() => winCtl('minimize')} className="w-2.5 h-2.5 rounded-full bg-[#FEBC2E] border border-[#DEA123]" />
              <button aria-label={t('topbar.maximize')} onClick={() => winCtl('toggleMaximize')} className="w-2.5 h-2.5 rounded-full bg-[#28C840] border border-[#1AAB29]" />
            </div>
          )}

          {onToggleMobileSidebar && (
            <button
              type="button"
              onClick={onToggleMobileSidebar}
              aria-label="展开对话列表"
              className="md:hidden p-1 rounded-md hover:bg-slate-100 text-slate-600 shrink-0"
            >
              <Menu size={15} />
            </button>
          )}
          {onToggleSidebar && (
            <Tooltip content={sidebarCollapsed ? t('topbar.openSidebar') : t('topbar.toggleSidebar')}>
              <button
                type="button"
                onClick={onToggleSidebar}
                aria-label={sidebarCollapsed ? t('topbar.openSidebar') : t('topbar.toggleSidebar')}
                className="hidden md:grid place-items-center p-1 rounded-md hover:bg-slate-100 text-slate-500 hover:text-slate-900 shrink-0 transition"
              >
                {sidebarCollapsed ? <PanelLeft size={15} /> : <PanelLeftClose size={15} />}
              </button>
            </Tooltip>
          )}

          <div className="flex items-center gap-2 text-[13px] min-w-0 text-slate-500">
            <button onClick={() => onNavigate('chat')} className="inline-flex items-center gap-2 hover:text-slate-950 transition shrink-0 font-bold text-slate-900 tracking-tight">
              <StarArkLogo size={22} />
              <span className="text-[14px]">StarArk</span>
            </button>
            {view === 'skill' && (
              <>
                <span className="text-slate-300 shrink-0">/</span>
                <span className="text-slate-900 font-semibold truncate">{activeSkill?.name ?? '技能模板'}</span>
              </>
            )}
            {view === 'chat' && activeThread && (status === 'running' || activeThread.files.length > 0) && (
              <StatusBadge status={status} />
            )}
          </div>
        </div>

        <button
          onClick={() => setOpen(true)}
          className="hidden sm:flex w-[240px] md:w-[320px] lg:w-[380px] shrink-0 h-8 px-3 rounded-lg bg-white hover:border-slate-300 border border-slate-200/80 shadow-xs items-center justify-center gap-2 text-[12px] text-slate-500 transition"
        >
          <Search size={13} className="shrink-0 text-slate-400" />
          <span className="truncate">{t('topbar.searchPlaceholder')}</span>
          <KbdK />
        </button>

        <div data-tauri-drag-region className="flex items-center justify-end gap-2 flex-1 min-w-0 shrink-0">
          <button
            onClick={() => setOpen(true)}
            aria-label={t('topbar.globalSearch')}
            className="sm:hidden p-1.5 rounded-md hover:bg-slate-100 text-slate-500"
          >
            <Search size={15} />
          </button>

          <Tooltip content={t('topbar.notificationsTooltip')}>
            <button onClick={onOpenNotify} aria-label={t('topbar.notificationsAria')} className="relative p-1.5 rounded-lg hover:bg-white/80 text-slate-500 shrink-0 transition">
              <Bell size={16} />
              {unreadCount > 0 && <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-rose-500 ring-2 ring-[#F5F6F8]" />}
            </button>
          </Tooltip>

          {isTauriEnv && !isMacOs && (
            <div className="flex items-center ml-1 gap-0.5 shrink-0">
              <Tooltip content={t('topbar.minimize')}>
                <button
                  type="button"
                  aria-label={t('topbar.minimize')}
                  onClick={() => winCtl('minimize')}
                  className="w-7 h-7 grid place-items-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition"
                >
                  <Minus size={13} />
                </button>
              </Tooltip>
              <Tooltip content={t('topbar.maximize')}>
                <button
                  type="button"
                  aria-label={t('topbar.maximize')}
                  onClick={() => winCtl('toggleMaximize')}
                  className="w-7 h-7 grid place-items-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition"
                >
                  <Square size={11} />
                </button>
              </Tooltip>
              <Tooltip content={t('topbar.close')}>
                <button
                  type="button"
                  aria-label={t('topbar.close')}
                  onClick={() => winCtl('close')}
                  className="w-7 h-7 grid place-items-center rounded-md text-slate-500 hover:bg-rose-500 hover:text-white transition"
                >
                  <X size={13} />
                </button>
              </Tooltip>
            </div>
          )}
        </div>
      </div>

      {toast && typeof document !== 'undefined' && createPortal(
        <div className="fixed top-12 left-1/2 -translate-x-1/2 z-[120] bg-slate-900 text-white text-xs px-3 py-2 rounded-lg shadow-lg fade-up">{toast}</div>,
        document.body,
      )}

      {open && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[100] bg-slate-900/20 backdrop-blur-[1px] flex items-start justify-center pt-16 sm:pt-24 px-3" onMouseDown={() => setOpen(false)}>
          <div className="w-[min(94vw,580px)] bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden fade-up" onMouseDown={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 px-4 h-12 border-b border-slate-100">
              <Command size={15} className="text-slate-400" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && firstAct?.()}
                placeholder={t('topbar.cmdPlaceholder')}
                className="flex-1 outline-none text-sm placeholder:text-slate-400"
              />
              <kbd className="text-[11px] text-slate-400 border rounded px-1.5">Esc</kbd>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-2">
              {quickActions.length === 0 && threadCmds.length === 0 && skillCmds.length === 0 && navCmds.length === 0 && (
                <div className="py-8 text-center text-sm text-slate-400">{t('topbar.cmdEmpty')}</div>
              )}
              {quickActions.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[10px] font-medium text-slate-400">{t('topbar.cmdGroupQuick')}</div>
                  {quickActions.map((it, i) => (
                    <button key={i} onClick={it.act} className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] text-slate-700 hover:bg-slate-100/80 text-left ${i === 0 ? 'bg-slate-50' : ''}`}>
                      {it.icon}<span className="flex-1">{it.label}</span>
                      <kbd className="text-[10px] text-slate-500 border border-slate-200 rounded px-1.5 py-0.5 bg-white tracking-wider font-sans">{it.kbd}</kbd>
                    </button>
                  ))}
                </div>
              )}
              {threadCmds.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[10px] font-medium text-slate-400">{t('topbar.cmdGroupThreads')}</div>
                  {threadCmds.map((it, i) => (
                    <button key={i} onClick={it.act} className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] text-slate-700 hover:bg-slate-100 text-left">
                      {it.icon}<span className="truncate">{it.label}</span>
                    </button>
                  ))}
                </div>
              )}
              {skillCmds.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[10px] font-medium text-slate-400">{t('topbar.cmdGroupSkills')}</div>
                  {skillCmds.map((it, i) => (
                    <button key={i} onClick={it.act} className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] text-slate-700 hover:bg-slate-100 text-left">
                      {it.icon}<span>{it.label}</span>
                    </button>
                  ))}
                </div>
              )}
              {navCmds.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[10px] font-medium text-slate-400">{t('topbar.cmdGroupWorkspace')}</div>
                  {navCmds.map((it, i) => (
                    <button key={i} onClick={it.act} className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] text-slate-700 hover:bg-slate-100 text-left">
                      <span className="text-slate-400">{it.icon}</span><span>{it.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </header>
  )
}
