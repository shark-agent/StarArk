import { useEffect, useState } from 'react'
import { Tooltip } from './ui/Tooltip'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  FileDiff,
  FlaskConical,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  Loader2,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import type { AgentThread, WorkbenchSettings } from '../types/agent'
import { generateCommitMessageAi } from '../utils/commitMessage'
import BrowserTab from './BrowserTab'
import DiffViewer from './DiffViewer'
import FileTreeTab from './FileTreeTab'
import GitTab from './GitTab'
import { useI18n } from '../i18n'

interface Props {
  thread: AgentThread
  settings?: WorkbenchSettings
  activeTab: 'files' | 'review' | 'git' | 'browser'
  onChangeTab: (tab: 'files' | 'review' | 'git' | 'browser') => void
  onNotice?: (msg: string, ok?: boolean) => void
  onMentionFile?: (file: string) => void
  fontSize: string
  ideName: string
  hasGit: boolean
  onClose: () => void
  onOpenIde: (file: string, line: number) => void
  onToggleFile: (file: string) => void
  onSandbox: () => void
  onApprove: () => void
  onForceApprove?: () => void
  onSmartMerge?: () => void
  mergingConflict?: boolean
  concurrentConflicts?: { file: string; threadTitle: string }[]
  conflictFiles?: string[]
  onRollback: () => void
  onDiscard: () => void
  onCommit: (msg: string) => Promise<void>
  onGoRepoSettings: () => void
}

export default function ChangesInspector({
  thread,
  settings,
  activeTab,
  onChangeTab,
  onNotice,
  onMentionFile,
  fontSize,
  ideName,
  hasGit,
  onClose,
  onOpenIde,
  onToggleFile,
  onSandbox,
  onApprove,
  onForceApprove,
  onSmartMerge,
  mergingConflict = false,
  concurrentConflicts = [],
  conflictFiles = [],
  onRollback,
  onDiscard,
  onCommit,
  onGoRepoSettings,
}: Props) {
  const { t } = useI18n()
  const defaultMsg = `chore: ${thread.title.slice(0, 48)}`
  const [commitMsg, setCommitMsg] = useState(defaultMsg)
  const [committing, setCommitting] = useState(false)
  const [generatingCommit, setGeneratingCommit] = useState(false)
  const [hasOpenFiles, setHasOpenFiles] = useState(false)
  const [customWidth, setCustomWidth] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem('starark_inspector_width'))
      return Number.isFinite(saved) && saved >= 320 ? saved : null
    } catch {
      return null
    }
  })

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const asideEl = (e.currentTarget as HTMLElement).parentElement
    const startW = asideEl ? asideEl.getBoundingClientRect().width : customWidth ?? 440
    let latest = Math.round(startW)
    let rafId: number | null = null
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    const onMove = (mv: MouseEvent) => {
      const maxW = Math.min(920, Math.max(420, window.innerWidth - 360))
      latest = Math.round(Math.min(maxW, Math.max(320, startW + (startX - mv.clientX))))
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
      setCustomWidth(latest)
      try {
        localStorage.setItem('starark_inspector_width', String(latest))
      } catch { /* ignore */ }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  useEffect(() => {
    setCommitMsg(defaultMsg)
  }, [thread.id, thread.title])

  const allFiles = thread.fileEdits.map((e) => e.file)
  const activeFiles = thread.selectedFiles ?? allFiles
  const multiFile = allFiles.length > 1
  const busy = thread.sandbox === 'running'

  const submitCommit = async () => {
    if (!commitMsg.trim() || committing) return
    setCommitting(true)
    try {
      await onCommit(commitMsg)
    } finally {
      setCommitting(false)
    }
  }

  const [visitedTabs, setVisitedTabs] = useState<Record<string, boolean>>(() => ({ [activeTab]: true }))

  useEffect(() => {
    setVisitedTabs((prev) => (prev[activeTab] ? prev : { ...prev, [activeTab]: true }))
  }, [activeTab])

  const wideFilesMode = activeTab === 'files' && hasOpenFiles
  const wideBrowserMode = activeTab === 'browser'

  return (
    <aside
      style={customWidth ? { width: `${customWidth}px` } : undefined}
      className={`fixed inset-y-0 right-0 z-40 shadow-2xl lg:relative lg:z-auto shrink-0 bg-[#FAFBFD] lg:rounded-2xl lg:border lg:border-slate-200/85 lg:shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col ${
        customWidth
          ? 'max-w-[96vw]'
          : wideFilesMode
            ? 'w-[min(96vw,700px)] lg:w-[500px] xl:w-[600px] 2xl:w-[700px]'
            : wideBrowserMode
              ? 'w-[min(96vw,620px)] lg:w-[460px] xl:w-[540px] 2xl:w-[620px]'
              : 'w-[min(94vw,460px)] lg:w-[360px] xl:w-[440px] 2xl:w-[520px]'
      }`}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('inspector.resizeAria')}
        onMouseDown={startResize}
        onDoubleClick={() => {
          setCustomWidth(null)
          try {
            localStorage.removeItem('starark_inspector_width')
          } catch { /* ignore */ }
        }}
        className="hidden lg:flex justify-center items-stretch absolute inset-y-4 -left-1 -translate-x-1/2 w-2.5 cursor-col-resize z-20 group"
      >
        <div className="w-[2px] h-full rounded-full bg-transparent group-hover:bg-blue-500/60 transition-colors" />
      </div>
      <div className="flex-1 flex flex-col min-h-0 lg:rounded-2xl overflow-hidden">
      <div className="h-11 shrink-0 px-3 flex items-center justify-between gap-2">
        <div className="inline-flex items-center rounded-lg bg-[#EAECEF] p-0.5 text-[11.5px]">
          <button
            type="button"
            onClick={() => onChangeTab('files')}
            className={`px-2.5 h-6 rounded-md inline-flex items-center gap-1 whitespace-nowrap transition ${
              activeTab === 'files' ? 'bg-white text-[#4268E8] font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <FolderTree size={12} />
            <span>{t('inspector.files')}</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('review')}
            className={`px-2.5 h-6 rounded-md inline-flex items-center gap-1 whitespace-nowrap transition ${
              activeTab === 'review' ? 'bg-white text-[#4268E8] font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileDiff size={12} />
            <span>{t('inspector.review')}</span>
            {thread.files.length > 0 && (
              <span className={`text-[10px] font-mono px-1 rounded ${activeTab === 'review' ? 'bg-[#EEF2FF] text-[#4268E8]' : 'bg-slate-200/80 text-slate-700'}`}>{thread.files.length}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('git')}
            className={`px-2.5 h-6 rounded-md inline-flex items-center gap-1 whitespace-nowrap transition ${
              activeTab === 'git' ? 'bg-white text-[#4268E8] font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <GitBranch size={12} />
            <span>{t('inspector.git')}</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('browser')}
            className={`px-2.5 h-6 rounded-md inline-flex items-center gap-1 whitespace-nowrap transition ${
              activeTab === 'browser' ? 'bg-white text-[#4268E8] font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Globe size={12} />
            <span>{t('inspector.browser')}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {activeTab === 'review' && thread.files.length > 0 && (
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap ${
                thread.applied
                  ? thread.verified
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-blue-50 text-blue-700 border border-blue-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              {thread.applied ? (thread.verified ? t('inspector.verified') : t('inspector.written')) : t('inspector.pending')}
            </span>
          )}
          <Tooltip content={t('inspector.closePanel')}>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('inspector.collapseAria')}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X size={15} />
            </button>
          </Tooltip>
        </div>
      </div>

      {(visitedTabs.files || activeTab === 'files') && (
        <div className={activeTab === 'files' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
          <FileTreeTab
            repoPath={thread.repoPath}
            ideName={ideName}
            onMentionFile={onMentionFile}
            onOpenIde={onOpenIde}
            onOpenFilesChange={setHasOpenFiles}
          />
        </div>
      )}
      {(visitedTabs.git || activeTab === 'git') && (
        <div className={activeTab === 'git' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
          <GitTab repoPath={thread.repoPath} worktreePath={thread.worktreePath} settings={settings} onNotice={onNotice} />
        </div>
      )}
      {activeTab === 'browser' && (
        <BrowserTab
          repoPath={thread.repoPath}
          onOpenFileInTree={(file) => {
            onChangeTab('files')
            window.setTimeout(() => {
              window.dispatchEvent(new CustomEvent('starark:open-file', { detail: { file } }))
            }, 40)
          }}
        />
      )}
      {(visitedTabs.review || activeTab === 'review') && (
      <div className={activeTab === 'review' ? 'flex-1 overflow-y-auto p-4 space-y-4' : 'hidden'}>
        {thread.files.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-[#FBFBFC] p-6 text-center space-y-2 mt-4">
            <div className="text-xs font-semibold text-slate-700">{t('inspector.noChangesTitle')}</div>
            <div className="text-[11.5px] text-slate-500 leading-relaxed">
              {t('inspector.noChangesDesc')}
            </div>
          </div>
        ) : (
          <>
            <DiffViewer
              files={thread.files}
              fileEdits={thread.fileEdits}
              fontSize={fontSize}
              onOpenIde={onOpenIde}
              ideName={ideName}
            />

            <section
              className={`rounded-xl border p-4 space-y-3 ${
                thread.applied ? 'bg-emerald-50/50 border-emerald-200' : 'bg-[#FFF8E6]/70 border-amber-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  {thread.applied ? (
                    <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle size={15} className="text-amber-500 shrink-0" />
                  )}
                  <span className={thread.applied ? 'text-emerald-900' : 'text-amber-900'}>
                    {thread.applied ? t('inspector.appliedMsg') : t('inspector.reviewMsg')}
                  </span>
                </div>
                {thread.sandbox === 'passed' && !thread.applied && (
                  <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-medium">
                    {t('inspector.sandboxPassed')}
                  </span>
                )}
              </div>

              {!thread.applied && multiFile && (
                <div className="space-y-1.5 pt-1 border-t border-amber-200/70">
                  <div className="text-[11px] font-medium text-amber-900/80">
                    {t('inspector.selectFiles', { selected: activeFiles.length, total: allFiles.length })}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {allFiles.map((f) => {
                      const checked = activeFiles.includes(f)
                      return (
                        <button
                          key={f}
                          type="button"
                          onClick={() => onToggleFile(f)}
                          className={`px-2 py-1 rounded-md border text-[11px] font-mono inline-flex items-center gap-1.5 transition ${
                            checked
                              ? 'bg-[#4268E8] border-[#4268E8] text-white'
                              : 'bg-white border-amber-200 text-slate-600 hover:border-slate-400'
                          }`}
                        >
                          <span className={`w-3.5 h-3.5 rounded grid place-items-center border ${checked ? 'border-white/40 bg-white/15' : 'border-slate-300 bg-white'}`}>
                            {checked && <Check size={9} strokeWidth={3.5} />}
                          </span>
                          <span>{f}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {concurrentConflicts.length > 0 && !thread.applied && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle size={12} className="text-amber-600 shrink-0" />
                    <span>{t('inspector.conflictDetected')}</span>
                  </div>
                  <div className="space-y-0.5 text-amber-800/90">
                    {concurrentConflicts.map((c, idx) => (
                      <div key={idx} className="font-mono truncate">
                        {t('inspector.conflictDetail', { file: c.file, title: c.threadTitle })}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {thread.error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[11.5px] text-rose-700 space-y-2 break-all">
                  <div>{thread.error}</div>
                  {conflictFiles.length > 0 && !thread.applied && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {onSmartMerge && (
                        <button
                          type="button"
                          disabled={mergingConflict}
                          onClick={onSmartMerge}
                          className="h-7 px-2.5 rounded-md bg-[#4268E8] text-white text-[11px] font-medium hover:bg-[#3557D0] inline-flex items-center gap-1 disabled:opacity-60 transition"
                        >
                          {mergingConflict ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                          <span>{mergingConflict ? t('inspector.merging') : t('inspector.smartMerge')}</span>
                        </button>
                      )}
                      {onForceApprove && (
                        <button
                          type="button"
                          disabled={mergingConflict}
                          onClick={onForceApprove}
                          className="h-7 px-2.5 rounded-md border border-rose-300 bg-white text-rose-700 text-[11px] font-medium hover:bg-rose-100/70"
                        >
                          {t('inspector.forceOverwrite')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {thread.applied && hasGit && (
                <div className="pt-2 border-t border-emerald-200/70 flex items-center gap-2">
                  {thread.committedHash ? (
                    <span className="text-xs text-emerald-800 font-mono flex items-center gap-1.5">
                      <GitCommitHorizontal size={14} /> {t('inspector.committed', { hash: thread.committedHash })}
                    </span>
                  ) : (
                    <>
                      <input
                        value={commitMsg}
                        onChange={(e) => setCommitMsg(e.target.value)}
                        placeholder={t('inspector.commitPlaceholder')}
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-emerald-200 bg-white text-xs font-mono outline-none focus:border-slate-900"
                      />
                      <Tooltip content={t('inspector.aiCommitTip')}>
                        <button
                          type="button"
                          disabled={generatingCommit}
                          onClick={async () => {
                            setGeneratingCommit(true)
                            try {
                              const r = await generateCommitMessageAi(thread.repoPath, allFiles, settings)
                              if (r.message) setCommitMsg(r.message)
                            } finally {
                              setGeneratingCommit(false)
                            }
                          }}
                          className="h-8 px-2.5 rounded-lg border border-emerald-200 bg-white text-emerald-800 text-xs hover:bg-emerald-50 inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                        >
                          {generatingCommit ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                          <span>{t('inspector.aiGen')}</span>
                        </button>
                      </Tooltip>
                      <button
                        type="button"
                        onClick={() => void submitCommit()}
                        disabled={committing || !commitMsg.trim()}
                        className="h-8 px-3 rounded-lg bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                      >
                        {committing ? <Loader2 size={12} className="animate-spin" /> : <GitCommitHorizontal size={12} />}
                        <span>{t('inspector.commit')}</span>
                      </button>
                    </>
                  )}
                </div>
              )}

              {thread.applied && !hasGit && (
                <div className="pt-2 border-t border-emerald-200/70 flex items-center justify-between gap-2 text-[11px] text-emerald-800/85">
                  <span>{t('inspector.noGitHint')}</span>
                  <button type="button" onClick={onGoRepoSettings} className="font-medium text-emerald-900 hover:underline inline-flex items-center gap-1 whitespace-nowrap">
                    {t('inspector.goSettings')} <ArrowRight size={11} />
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                {!thread.applied ? (
                  <>
                    <button
                      type="button"
                      onClick={onDiscard}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-500 hover:text-rose-600 hover:border-rose-200 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Trash2 size={12} /> {t('inspector.discard')}
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={onSandbox}
                        disabled={busy || activeFiles.length === 0}
                        className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                      >
                        {busy ? <Loader2 size={12} className="animate-spin text-blue-600" /> : <FlaskConical size={12} />}
                        <span>{busy ? t('inspector.sandboxing') : t('inspector.sandbox')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onApprove}
                        disabled={activeFiles.length === 0}
                        className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 shadow-xs transition"
                      >
                        <Check size={12} /> {t('inspector.apply')}{multiFile && activeFiles.length < allFiles.length ? ` (${activeFiles.length})` : ''}
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={onRollback}
                    className="ml-auto h-8 px-3.5 rounded-lg border border-rose-300 bg-white text-xs text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Undo2 size={12} /> {t('inspector.rollbackBtn')}
                  </button>
                )}
              </div>
            </section>
          </>
        )}
      </div>
      )}
      </div>
    </aside>
  )
}
