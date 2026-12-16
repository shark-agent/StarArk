import { useEffect, useState } from 'react'
import { FileCode2, GitCommitHorizontal, History, Loader2, Minus, Plus, RefreshCw, Sparkles } from 'lucide-react'
import type { WorkbenchSettings } from '../types/agent'
import { generateCommitMessageAi } from '../utils/commitMessage'
import {
  fetchGitCommitDetail,
  fetchGitFileDiff,
  fetchGitLog,
  fetchGitStatusDetail,
  gitCommitFiles,
  runGitStageAction,
  type GitLogEntry,
  type GitStatusDetailResult,
} from '../utils/desktopApi'
import { Tooltip } from './ui/Tooltip'
import { useI18n } from '../i18n'

interface Props {
  repoPath: string
  worktreePath?: string
  settings?: WorkbenchSettings
  onNotice?: (msg: string, ok?: boolean) => void
}

function DiffLines({ diff }: { diff: string }) {
  const { t } = useI18n()
  if (!diff.trim()) {
    return <div className="p-3 text-[11px] text-slate-400">{t('git.noDiff')}</div>
  }
  return (
    <pre className="p-2.5 font-mono text-[11px] leading-relaxed overflow-x-auto bg-white">
      {diff.split(/\r?\n/).map((line, i) => {
        const cls = line.startsWith('+') && !line.startsWith('+++')
          ? 'bg-emerald-50 text-emerald-800'
          : line.startsWith('-') && !line.startsWith('---')
            ? 'bg-rose-50 text-rose-800'
            : line.startsWith('@@')
              ? 'bg-blue-50/70 text-blue-700'
              : 'text-slate-600'
        return (
          <div key={i} className={`px-1.5 whitespace-pre ${cls}`}>
            {line || ' '}
          </div>
        )
      })}
    </pre>
  )
}

export default function GitTab({ repoPath, worktreePath, settings, onNotice }: Props) {
  const { t } = useI18n()
  const [scope, setScope] = useState<'main' | 'worktree'>('main')
  const effectivePath = scope === 'worktree' && worktreePath ? worktreePath : repoPath
  const [subTab, setSubTab] = useState<'status' | 'log'>('status')
  const [loading, setLoading] = useState(false)
  const [statusData, setStatusData] = useState<GitStatusDetailResult | null>(null)
  const [commits, setCommits] = useState<GitLogEntry[]>([])
  const [selectedDiffTitle, setSelectedDiffTitle] = useState('')
  const [selectedDiff, setSelectedDiff] = useState('')
  const [loadingDiff, setLoadingDiff] = useState(false)
  const [selectedCommitHash, setSelectedCommitHash] = useState('')
  const [commitFiles, setCommitFiles] = useState<{ status: string; file: string }[]>([])
  const [commitMsg, setCommitMsg] = useState('')
  const [committing, setCommitting] = useState(false)
  const [generatingMsg, setGeneratingMsg] = useState(false)
  const [commitFeedback, setCommitFeedback] = useState('')

  const refreshAll = async () => {
    if (!effectivePath) return
    setLoading(true)
    try {
      const [st, lg] = await Promise.all([fetchGitStatusDetail(effectivePath), fetchGitLog(effectivePath, 25)])
      setStatusData(st)
      if (lg.ok) setCommits(lg.commits)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setSelectedDiff('')
    setSelectedDiffTitle('')
    setSelectedCommitHash('')
    void refreshAll()
  }, [effectivePath])

  const openFileDiff = async (file: string, staged: boolean, untracked = false) => {
    setSelectedDiffTitle(`${staged ? t('git.stagedPrefix') : ''}${file}`)
    setLoadingDiff(true)
    try {
      const r = await fetchGitFileDiff(effectivePath, file, { staged, untracked })
      setSelectedDiff(r.diff)
    } finally {
      setLoadingDiff(false)
    }
  }

  const openCommit = async (c: GitLogEntry) => {
    setSelectedCommitHash(c.hash)
    setSelectedDiffTitle(`${c.shortHash} · ${c.subject}`)
    setLoadingDiff(true)
    try {
      const r = await fetchGitCommitDetail(effectivePath, c.hash)
      setCommitFiles(r.files)
      setSelectedDiff(r.diff)
    } finally {
      setLoadingDiff(false)
    }
  }

  const handleStage = async (action: 'stage' | 'unstage', file: string) => {
    await runGitStageAction(effectivePath, action, file)
    await refreshAll()
  }

  const handleGenerateCommitMsg = async () => {
    if (generatingMsg || !statusData) return
    setGeneratingMsg(true)
    setCommitFeedback('')
    try {
      const files = [
        ...statusData.staged.map((s) => s.file),
        ...statusData.unstaged.map((s) => s.file),
        ...statusData.untracked,
      ]
      const res = await generateCommitMessageAi(effectivePath, files, settings)
      if (res.message) setCommitMsg(res.message)
      if (res.note) setCommitFeedback(res.note)
    } finally {
      setGeneratingMsg(false)
    }
  }

  const handleCommit = async () => {
    if (committing || !commitMsg.trim() || !statusData) return
    setCommitting(true)
    setCommitFeedback('')
    try {
      const hasStaged = statusData.staged.length > 0
      const r = await gitCommitFiles(effectivePath, [], commitMsg.trim(), !hasStaged)
      setCommitFeedback(r.message)
      onNotice?.(r.message, r.ok)
      if (r.ok) {
        setCommitMsg('')
        setSelectedDiff('')
        setSelectedDiffTitle('')
        await refreshAll()
      }
    } finally {
      setCommitting(false)
    }
  }

  if (statusData && !statusData.hasGit) {
    return (
      <div className="flex-1 p-5 flex items-center justify-center text-center">
        <div className="text-xs text-slate-500">{t('git.notInitialized')}</div>
      </div>
    )
  }

  const totalDirty = (statusData?.staged.length ?? 0) + (statusData?.unstaged.length ?? 0) + (statusData?.untracked.length ?? 0)

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-white">
      <div className="shrink-0 px-3 py-2 border-b border-slate-100 flex items-center justify-between gap-2 bg-[#FBFBFC]">
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSubTab('status')}
            className={`px-2.5 h-6 rounded-md inline-flex items-center gap-1 transition ${
              subTab === 'status' ? 'bg-white text-slate-900 font-semibold shadow-2xs' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <GitCommitHorizontal size={11} />
            <span>{t('git.workspace', { count: totalDirty })}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('log')}
            className={`px-2.5 h-6 rounded-md inline-flex items-center gap-1 transition ${
              subTab === 'log' ? 'bg-white text-slate-900 font-semibold shadow-2xs' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <History size={11} />
            <span>{t('git.history', { count: commits.length })}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {worktreePath && (
            <Tooltip content={scope === 'worktree' ? t('git.worktreeTipActive') : t('git.worktreeTipMain')}>
              <button
                type="button"
                onClick={() => setScope((s) => (s === 'main' ? 'worktree' : 'main'))}
                className={`px-1.5 py-0.5 rounded border text-[10px] font-medium transition ${
                  scope === 'worktree'
                    ? 'bg-blue-50 border-blue-200 text-blue-700'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {scope === 'worktree' ? t('git.worktreeLabel') : t('git.mainWorkspace')}
              </button>
            </Tooltip>
          )}
          <Tooltip content={t('git.refreshTip')}>
            <button
              type="button"
              onClick={() => void refreshAll()}
              aria-label={t('git.refreshAria')}
              className="p-1 rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            </button>
          </Tooltip>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col">
        {subTab === 'status' && totalDirty > 0 && (
          <div className="shrink-0 px-3 py-2.5 border-b border-slate-100 bg-slate-50/70 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-slate-700">
                {t('git.commitChanges', { staged: statusData?.staged.length ?? 0, total: totalDirty })}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleStage('stage', '*')}
                  className="text-blue-700 hover:underline"
                >
                  {t('git.stageAll')}
                </button>
                {(statusData?.staged.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleStage('unstage', '*')}
                    className="text-slate-500 hover:underline"
                  >
                    {t('git.unstageAll')}
                  </button>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={commitMsg}
                onChange={(e) => setCommitMsg(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && commitMsg.trim()) {
                    e.preventDefault()
                    void handleCommit()
                  }
                }}
                placeholder={t('git.commitPlaceholder')}
                className="flex-1 min-w-0 h-7 px-2 rounded-md border border-slate-200 bg-white font-mono text-[11px] text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400"
              />
              <Tooltip content={t('git.aiGenTip')}>
                <button
                  type="button"
                  disabled={generatingMsg}
                  onClick={() => void handleGenerateCommitMsg()}
                  className="h-7 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  {generatingMsg ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} className="text-amber-500" />}
                  <span>{t('git.aiGen')}</span>
                </button>
              </Tooltip>
              <button
                type="button"
                disabled={committing || !commitMsg.trim()}
                onClick={() => void handleCommit()}
                className="h-7 px-2.5 rounded-md bg-[#4268E8] text-white text-[11px] font-medium hover:bg-[#3557D0] inline-flex items-center gap-1 shrink-0 disabled:opacity-40 transition"
              >
                {committing ? <Loader2 size={11} className="animate-spin" /> : <GitCommitHorizontal size={11} />}
                <span>{(statusData?.staged.length ?? 0) > 0 ? t('git.commit') : t('git.stageAndCommit')}</span>
              </button>
            </div>
            {commitFeedback && (
              <div className="text-[10.5px] text-slate-500 truncate">{commitFeedback}</div>
            )}
          </div>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
          {subTab === 'status' ? (
          <div className="p-3 space-y-3 text-xs">
            {totalDirty === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-[#FBFBFC] p-5 text-center text-[11.5px] text-slate-500">
                {t('git.cleanWorkspace')}
              </div>
            ) : (
              <>
                {statusData && statusData.staged.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-700">{t('git.stagedChanges', { count: statusData.staged.length })}</div>
                    {statusData.staged.map((item) => (
                      <div key={`st-${item.file}`} className="group flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg hover:bg-slate-50">
                        <button
                          type="button"
                          onClick={() => void openFileDiff(item.file, true)}
                          className="flex-1 min-w-0 flex items-center gap-1.5 text-left font-mono text-[11px] text-slate-800"
                        >
                          <span className="text-emerald-600 font-semibold w-3 shrink-0">{item.status}</span>
                          <span className="truncate">{item.file}</span>
                        </button>
                        <Tooltip content={t('git.unstageFile')}>
                          <button
                            type="button"
                            onClick={() => void handleStage('unstage', item.file)}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-slate-200 text-slate-500"
                          >
                            <Minus size={11} />
                          </button>
                        </Tooltip>
                      </div>
                    ))}
                  </div>
                )}

                {statusData && statusData.unstaged.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-amber-700">{t('git.unstagedChanges', { count: statusData.unstaged.length })}</div>
                    {statusData.unstaged.map((item) => (
                      <div key={`us-${item.file}`} className="group flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg hover:bg-slate-50">
                        <button
                          type="button"
                          onClick={() => void openFileDiff(item.file, false)}
                          className="flex-1 min-w-0 flex items-center gap-1.5 text-left font-mono text-[11px] text-slate-800"
                        >
                          <span className="text-amber-600 font-semibold w-3 shrink-0">{item.status}</span>
                          <span className="truncate">{item.file}</span>
                        </button>
                        <Tooltip content={t('git.stageFile')}>
                          <button
                            type="button"
                            onClick={() => void handleStage('stage', item.file)}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-slate-200 text-slate-500"
                          >
                            <Plus size={11} />
                          </button>
                        </Tooltip>
                      </div>
                    ))}
                  </div>
                )}

                {statusData && statusData.untracked.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500">{t('git.untrackedFiles', { count: statusData.untracked.length })}</div>
                    {statusData.untracked.map((file) => (
                      <div key={`ut-${file}`} className="group flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg hover:bg-slate-50">
                        <button
                          type="button"
                          onClick={() => void openFileDiff(file, false, true)}
                          className="flex-1 min-w-0 flex items-center gap-1.5 text-left font-mono text-[11px] text-slate-700"
                        >
                          <span className="text-slate-400 font-semibold w-3 shrink-0">U</span>
                          <span className="truncate">{file}</span>
                        </button>
                        <Tooltip content={t('git.stageNewFile')}>
                          <button
                            type="button"
                            onClick={() => void handleStage('stage', file)}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-slate-200 text-slate-500"
                          >
                            <Plus size={11} />
                          </button>
                        </Tooltip>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="p-2.5 space-y-1">
            {commits.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">{t('git.noCommits')}</div>
            ) : (
              commits.map((c) => (
                <button
                  key={c.hash}
                  type="button"
                  onClick={() => void openCommit(c)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg border transition ${
                    selectedCommitHash === c.hash
                      ? 'border-slate-900 bg-slate-50'
                      : 'border-transparent hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono font-semibold text-blue-700">{c.shortHash}</span>
                    <span className="text-[10px] text-slate-400">{c.date}</span>
                  </div>
                  <div className="text-[12px] font-medium text-slate-800 truncate mt-0.5">{c.subject}</div>
                  <div className="text-[10.5px] text-slate-400 mt-0.5">{c.author}</div>
                </button>
              ))
            )}
          </div>
        )}
        </div>

        {(selectedDiffTitle || loadingDiff) ? (
          <div className="shrink-0 max-h-[46%] flex flex-col border-t border-slate-200 bg-[#FBFBFC]">
            <div className="shrink-0 px-3 py-1.5 border-b border-slate-100 flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-700">
              <span className="truncate font-mono">{selectedDiffTitle}</span>
              {loadingDiff && <Loader2 size={11} className="animate-spin text-slate-400 shrink-0" />}
            </div>
            {subTab === 'log' && commitFiles.length > 0 && (
              <div className="shrink-0 px-3 py-1.5 border-b border-slate-100 flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                {commitFiles.map((f) => (
                  <span key={f.file} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px] text-slate-600">
                    <FileCode2 size={10} className="text-slate-400" />
                    <b>{f.status}</b> {f.file}
                  </span>
                ))}
              </div>
            )}
            <div className="flex-1 min-h-0 overflow-y-auto">
              <DiffLines diff={selectedDiff} />
            </div>
          </div>
        ) : subTab === 'status' && totalDirty > 0 ? (
          <div className="shrink-0 px-4 py-6 border-t border-slate-100 bg-[#FBFBFC] text-center space-y-1">
            <div className="text-[12px] font-medium text-slate-600">{t('git.clickToDiff')}</div>
            <div className="text-[11px] text-slate-400">{t('git.diffHint')}</div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
