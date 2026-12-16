import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Copy,
  ExternalLink,
  GitBranch,
  GitMerge,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react'
import {
  createOrBindRemoteRepo,
  fetchGitBranches,
  generateSshKey,
  inspectGitSshAndGh,
  runGitBranchAction,
  setBrowserOccluded,
  type GitBranchEntry,
  type GitSshInspectResult,
} from '../utils/desktopApi'
import { Tooltip } from './ui/Tooltip'
import { useI18n } from '../i18n'

interface Props {
  repoPath: string
  repoName: string
  currentBranch: string
  hasGit: boolean
  onBranchChanged: (branch: string, notice: string, ok?: boolean) => void
}

function toWebRepoUrl(raw: string): string {
  const s = raw.trim().replace(/\.git$/i, '')
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  const sshMatch = s.match(/^git@([^:]+):(.+)$/i)
  if (sshMatch) return `https://${sshMatch[1]}/${sshMatch[2]}`
  return ''
}

export function BranchPopover({ repoPath, repoName, currentBranch, hasGit, onBranchChanged }: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [busyAction, setBusyAction] = useState('')
  const [branches, setBranches] = useState<GitBranchEntry[]>([])
  const [activeCurrent, setActiveCurrent] = useState(currentBranch || 'main')
  const [search, setSearch] = useState('')
  const [newBranch, setNewBranch] = useState('')
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null)
  const [copiedBranch, setCopiedBranch] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [configOpen, setConfigOpen] = useState(false)
  const [remoteUrl, setRemoteUrl] = useState('')
  const [gitUserName, setGitUserName] = useState('')
  const [gitUserEmail, setGitUserEmail] = useState('')
  const [sshInfo, setSshInfo] = useState<GitSshInspectResult | null>(null)
  const [copiedPub, setCopiedPub] = useState(false)
  const [pushedWebUrl, setPushedWebUrl] = useState('')
  const rootRef = useRef<HTMLDivElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 })

  const updatePopoverPos = useCallback(() => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const popoverWidth = 320
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - popoverWidth - 12))
    setPopoverPos({ top: rect.bottom + 6, left })
  }, [])

  useEffect(() => {
    setActiveCurrent(currentBranch || 'main')
  }, [currentBranch])

  const loadBranches = async () => {
    if (!repoPath || !hasGit) return
    setLoading(true)
    setErrorMsg('')
    try {
      const res = await fetchGitBranches(repoPath)
      if (res.ok) {
        setBranches(res.branches)
        if (res.current) setActiveCurrent(res.current)
        if (res.config) {
          setRemoteUrl(res.config.remoteUrl || '')
          setGitUserName(res.config.userName || '')
          setGitUserEmail(res.config.userEmail || '')
        }
      } else {
        setErrorMsg(res.message || t('branch.readError'))
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : t('branch.readFailed'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setBrowserOccluded('branch-popover', open)
    if (open) {
      updatePopoverPos()
      void loadBranches()
      void inspectGitSshAndGh().then(setSshInfo)
    }
    return () => setBrowserOccluded('branch-popover', false)
  }, [open, repoPath, updatePopoverPos])

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false)
      }
    }
    const onReposition = () => updatePopoverPos()
    document.addEventListener('mousedown', onDocDown)
    window.addEventListener('resize', onReposition)
    window.addEventListener('scroll', onReposition, true)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      window.removeEventListener('resize', onReposition)
      window.removeEventListener('scroll', onReposition, true)
    }
  }, [open, updatePopoverPos])

  const runAction = async (
    action: 'checkout' | 'create' | 'rename' | 'delete' | 'fetch' | 'pull' | 'push' | 'merge-main' | 'set-config',
    extra?: { branch?: string; newName?: string; force?: boolean },
  ) => {
    setBusyAction(`${action}:${extra?.branch || ''}`)
    setErrorMsg('')
    try {
      const res = await runGitBranchAction({
        path: repoPath,
        action,
        branch: extra?.branch,
        newName: extra?.newName,
        force: extra?.force,
        remoteUrl: action === 'set-config' ? remoteUrl : undefined,
        userName: action === 'set-config' ? gitUserName : undefined,
        userEmail: action === 'set-config' ? gitUserEmail : undefined,
      })
      if (!res.ok) {
        setErrorMsg(res.message || t('branch.opFailed'))
        if (/远端仓库|origin/i.test(res.message || '')) setConfigOpen(true)
        onBranchChanged(activeCurrent, res.message || t('branch.gitOpFailed'), false)
        return
      }
      const nextBranch = res.current || activeCurrent
      setActiveCurrent(nextBranch)
      if (action === 'create') setNewBranch('')
      if (action === 'rename') setRenaming(null)
      if (action === 'push') {
        const web = toWebRepoUrl(remoteUrl)
        if (web) setPushedWebUrl(web)
      }
      onBranchChanged(nextBranch, res.message, true)
      await loadBranches()
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('branch.opException')
      setErrorMsg(msg)
    } finally {
      setBusyAction('')
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return branches
    return branches.filter((b) => b.name.toLowerCase().includes(q) || b.lastCommit.toLowerCase().includes(q))
  }, [branches, search])

  const copyName = (name: string) => {
    void navigator.clipboard?.writeText(name)
    setCopiedBranch(name)
    window.setTimeout(() => setCopiedBranch(''), 1400)
  }

  return (
    <div ref={rootRef} className="relative max-w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={!hasGit}
        className="inline-flex items-center gap-1 max-w-full min-w-0 rounded-md border border-slate-200/80 bg-slate-50/90 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 transition-colors"
      >
        <GitBranch size={11} className="text-slate-500 shrink-0" />
        <span className="truncate min-w-0 max-w-[160px] font-mono">
          {repoName} · {activeCurrent}
        </span>
        {hasGit && <span className="text-[9px] text-slate-400 shrink-0">▾</span>}
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ top: popoverPos.top, left: popoverPos.left }}
            className="fixed z-50 w-80 max-w-[calc(100vw-24px)] rounded-xl border border-slate-200/90 bg-white shadow-xl"
          >
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-slate-900">{t('branch.consoleTitle')}</div>
              <div className="text-[10.5px] text-slate-400 truncate font-mono">{t('branch.current', { name: activeCurrent })}</div>
            </div>
            <div className="flex items-center gap-0.5">
              <Tooltip content={t('branch.configTip')}>
                <button
                  type="button"
                  onClick={() => setConfigOpen((v) => !v)}
                  className={`rounded-md p-1 transition ${configOpen ? 'bg-[#4268E8] text-white' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'}`}
                >
                  <Settings2 size={12} />
                </button>
              </Tooltip>
              <Tooltip content={t('branch.refreshTip')}>
                <button
                  type="button"
                  onClick={() => void loadBranches()}
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                </button>
              </Tooltip>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1 border-b border-slate-100 bg-slate-50/70 px-2.5 py-2">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction('fetch')}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              {busyAction.startsWith('fetch') ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
              Fetch
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction('pull')}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              {busyAction.startsWith('pull') ? <Loader2 size={11} className="animate-spin" /> : <ArrowDownToLine size={11} />}
              {t('branch.pull')}
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction('push')}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              {busyAction.startsWith('push') ? <Loader2 size={11} className="animate-spin" /> : <ArrowUpFromLine size={11} />}
              {t('branch.push')}
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void runAction('merge-main', { branch: 'main' })}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              {busyAction.startsWith('merge-main') ? <Loader2 size={11} className="animate-spin" /> : <GitMerge size={11} />}
              {t('branch.merge')}
            </button>
          </div>

          {configOpen && (
            <div className="border-b border-slate-100 bg-slate-50/50 px-2.5 py-2 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between text-[10.5px] font-semibold text-slate-600">
                <span>{t('branch.configSection')}</span>
                {!remoteUrl && <span className="text-amber-600 font-normal">{t('branch.noRemote')}</span>}
              </div>
              <input
                type="text"
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
                placeholder={t('branch.originPlaceholder')}
                className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={gitUserName}
                  onChange={(e) => setGitUserName(e.target.value)}
                  placeholder="user.name"
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400"
                />
                <input
                  type="text"
                  value={gitUserEmail}
                  onChange={(e) => setGitUserEmail(e.target.value)}
                  placeholder="user.email"
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400"
                />
              </div>
              <div className="flex items-center justify-between gap-1.5 pt-0.5">
                <span className="text-[10px] text-slate-400 truncate">
                  {sshInfo?.hasKey ? t('branch.sshReady', { type: sshInfo.keyType }) : t('branch.sshMissing')}
                  {sshInfo?.ghAuthed ? ` · gh@${sshInfo.ghUser || t('branch.ghAuthed')}` : ''}
                </span>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void runAction('set-config')}
                  className="rounded-md bg-[#4268E8] px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-[#3557D0] disabled:opacity-40 shrink-0 transition"
                >
                  {busyAction.startsWith('set-config') ? t('branch.savingConfig') : t('branch.saveConfig')}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-200/70">
                {sshInfo?.hasKey ? (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(sshInfo.publicKey)
                      setCopiedPub(true)
                      window.setTimeout(() => setCopiedPub(false), 1600)
                    }}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-100"
                  >
                    <KeyRound size={10} />
                    {copiedPub ? t('branch.copiedPub') : t('branch.copyPub')}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={async () => {
                      setBusyAction('keygen')
                      const r = await generateSshKey(gitUserEmail || 'starark@local')
                      setBusyAction('')
                      onBranchChanged(activeCurrent, r.message, r.ok)
                      void inspectGitSshAndGh().then(setSshInfo)
                    }}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-100"
                  >
                    <KeyRound size={10} /> {t('branch.genKey')}
                  </button>
                )}
                {!remoteUrl && sshInfo?.ghAuthed && (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={async () => {
                      setBusyAction('gh-create')
                      const r = await createOrBindRemoteRepo({ path: repoPath, repoName, visibility: 'private' })
                      setBusyAction('')
                      if (r.ok && r.remoteUrl) {
                        setRemoteUrl(r.remoteUrl)
                        const web = toWebRepoUrl(r.remoteUrl)
                        if (web) setPushedWebUrl(web)
                      }
                      onBranchChanged(activeCurrent, r.message, r.ok)
                      if (!r.ok) setErrorMsg(r.message)
                    }}
                    className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10.5px] text-blue-700 hover:bg-blue-100"
                  >
                    {t('branch.createPrivateGh')}
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="border-b border-slate-100 px-2.5 py-2 space-y-1.5">
            <div className="relative">
              <Search size={11} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('branch.filterPlaceholder')}
                className="w-full rounded-lg border border-slate-200 bg-slate-50/70 py-1 pl-7 pr-2 text-[11.5px] text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400 focus:bg-white"
              />
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newBranch.trim()) {
                    e.preventDefault()
                    void runAction('create', { branch: newBranch.trim() })
                  }
                }}
                placeholder={t('branch.newPlaceholder')}
                className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11.5px] text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400"
              />
              <button
                type="button"
                disabled={!newBranch.trim() || Boolean(busyAction)}
                onClick={() => void runAction('create', { branch: newBranch.trim() })}
                className="inline-flex items-center gap-1 rounded-lg bg-[#4268E8] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#3557D0] disabled:opacity-40 transition"
              >
                <Plus size={11} />
                {t('branch.create')}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="border-b border-rose-100 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700 break-words">
              {errorMsg}
            </div>
          )}

          {pushedWebUrl && (
            <div className="border-b border-emerald-100 bg-emerald-50 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-emerald-800">
              <span className="truncate">{t('branch.pushedRemote')}</span>
              <button
                type="button"
                onClick={() => window.open(pushedWebUrl, '_blank', 'noopener,noreferrer')}
                className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline shrink-0"
              >
                {t('branch.openRepo')} <ExternalLink size={11} />
              </button>
            </div>
          )}

          <div className="max-h-60 overflow-y-auto py-1">
            {loading && branches.length === 0 ? (
              <div className="flex items-center justify-center gap-1.5 py-6 text-[11.5px] text-slate-400">
                <Loader2 size={13} className="animate-spin" />
                {t('branch.loading')}
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-5 text-center text-[11.5px] text-slate-400">{t('branch.noMatch')}</div>
            ) : (
              filtered.map((b) => (
                <div
                  key={b.name}
                  className={`group flex items-center justify-between gap-1.5 px-2.5 py-1.5 text-[11.5px] hover:bg-slate-50 ${
                    b.isCurrent ? 'bg-slate-50/90' : ''
                  }`}
                >
                  {renaming?.from === b.name ? (
                    <div className="flex flex-1 items-center gap-1">
                      <input
                        type="text"
                        autoFocus
                        value={renaming.to}
                        onChange={(e) => setRenaming({ ...renaming, to: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && renaming.to.trim()) {
                            void runAction('rename', { branch: renaming.from, newName: renaming.to.trim() })
                          } else if (e.key === 'Escape') {
                            setRenaming(null)
                          }
                        }}
                        className="flex-1 rounded border border-slate-300 px-1.5 py-0.5 font-mono text-[11px] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          renaming.to.trim() &&
                          void runAction('rename', { branch: renaming.from, newName: renaming.to.trim() })
                        }
                        className="rounded bg-[#4268E8] px-1.5 py-0.5 text-[10px] text-white"
                      >
                        {t('branch.confirm')}
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => !b.isCurrent && void runAction('checkout', { branch: b.name })}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <span className="w-3 shrink-0 text-emerald-600">
                          {b.isCurrent && <Check size={12} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`truncate font-mono ${b.isCurrent ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>
                              {b.name}
                            </span>
                            {b.isRemote && (
                              <span className="rounded bg-slate-100 px-1 text-[9.5px] text-slate-500">remote</span>
                            )}
                            {b.track && (
                              <span className="rounded bg-blue-50 px-1 text-[9.5px] text-blue-700">{b.track}</span>
                            )}
                          </div>
                          {b.lastCommit && (
                            <div className="truncate text-[10px] text-slate-400">{b.lastCommit}</div>
                          )}
                        </div>
                      </button>
                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                        <Tooltip content={t('branch.copyName')}>
                          <button
                            type="button"
                            onClick={() => copyName(b.name)}
                            className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                          >
                            {copiedBranch === b.name ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                          </button>
                        </Tooltip>
                        {!b.isRemote && (
                          <Tooltip content={t('branch.rename')}>
                            <button
                              type="button"
                              onClick={() => setRenaming({ from: b.name, to: b.name })}
                              className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                            >
                              <Pencil size={11} />
                            </button>
                          </Tooltip>
                        )}
                        {!b.isRemote && !b.isCurrent && (
                          <Tooltip content={t('branch.delete')}>
                            <button
                              type="button"
                              onClick={() => void runAction('delete', { branch: b.name, force: false })}
                              className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600"
                            >
                              <Trash2 size={11} />
                            </button>
                          </Tooltip>
                        )}
                      </div>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
        </div>,
          document.body,
        )}
    </div>
  )
}
