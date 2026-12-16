import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, FlaskConical, Loader2, Check, Sparkles, Undo2, GitCommitHorizontal, Trash2 } from 'lucide-react'
import type { ApprovalData, Phase } from '../types/agent'
import type { SandboxState } from '../App'
import { useI18n } from '../i18n'

interface Props {
  data: ApprovalData
  checks: Record<string, boolean>
  onToggle: (id: string) => void
  phase: Phase
  verified: boolean
  sandbox: SandboxState
  error?: string
  hasGit?: boolean
  defaultCommitMsg?: string
  committedHash?: string
  files?: string[]
  selectedFiles?: string[]
  onToggleFile?: (file: string) => void
  onRefine?: (feedback: string) => Promise<void>
  onGoRepoSettings?: () => void
  onSandbox: () => void
  onApprove: () => void
  onRollback: () => void
  onDiscard?: () => void
  onCommit?: (msg: string) => Promise<void>
}

export default function ApprovalCard({
  data,
  checks,
  onToggle,
  phase,
  verified,
  sandbox,
  error,
  hasGit,
  defaultCommitMsg = '',
  committedHash,
  files = [],
  selectedFiles,
  onToggleFile,
  onRefine,
  onGoRepoSettings,
  onSandbox,
  onApprove,
  onRollback,
  onDiscard,
  onCommit,
}: Props) {
  const { t } = useI18n()
  const done = phase === 'executed'
  const busy = sandbox === 'running'
  const [commitMsg, setCommitMsg] = useState(defaultCommitMsg)
  const [committing, setCommitting] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [refining, setRefining] = useState(false)

  const activeFiles = selectedFiles ?? files
  const multiFile = files.length > 1

  useEffect(() => {
    setCommitMsg(defaultCommitMsg)
  }, [defaultCommitMsg])

  const submitCommit = async () => {
    if (!onCommit || !commitMsg.trim() || committing) return
    setCommitting(true)
    try {
      await onCommit(commitMsg)
    } finally {
      setCommitting(false)
    }
  }

  const submitRefine = async () => {
    const q = feedback.trim()
    if (!onRefine || !q || refining) return
    setRefining(true)
    try {
      await onRefine(q)
      setFeedback('')
    } finally {
      setRefining(false)
    }
  }

  return (
    <section className={`rounded-xl border px-5 py-4 transition-colors ${done ? 'bg-emerald-50/60 border-emerald-300' : 'bg-[#FFF8E6] border-amber-300'}`}>
      <div className="flex items-center gap-2 flex-wrap">
        {done ? <CheckCircle2 size={16} className="text-emerald-600" /> : <AlertTriangle size={16} className="text-amber-500" />}
        <h2 className={`text-sm font-semibold ${done ? 'text-emerald-800' : 'text-amber-900'}`}>{done ? t('approval.doneTitle') : t('approval.pendingTitle')}</h2>
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-medium">
          {done ? (verified ? t('approval.verified') : t('approval.verifying')) : sandbox === 'passed' ? t('approval.sandboxPassed') : data.testBadge}
        </span>
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/80 border border-slate-200 text-slate-600 font-mono whitespace-nowrap shrink-0">
          {done ? t('approval.writtenBadge', { after: data.after }) : data.tscBadge}
        </span>
      </div>

      <p className="mt-2 text-[13px] text-slate-700 leading-relaxed">
        {done ? t('approval.doneDesc', { label: data.metricLabel, after: data.after }) : data.conclusion}
      </p>

      <ul className="mt-3 space-y-2">
        {data.checklist.map((c) => (
          <li key={c.id}>
            <button disabled={done} onClick={() => onToggle(c.id)} className="flex items-center gap-2.5 text-[13px] text-slate-800 text-left disabled:cursor-default">
              <span className={`w-4 h-4 rounded grid place-items-center border shrink-0 ${checks[c.id] ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-slate-300'}`}>
                {checks[c.id] && <Check size={11} strokeWidth={3.5} />}
              </span>
              {c.text}
            </button>
          </li>
        ))}
      </ul>

      {!done && multiFile && onToggleFile && (
        <div className="mt-3 pt-2.5 border-t border-amber-200/70 space-y-1.5">
          <div className="text-[11px] font-medium text-amber-900/80">
            {t('approval.selectFiles', { selected: activeFiles.length, total: files.length })}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {files.map((f) => {
              const checked = activeFiles.includes(f)
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => onToggleFile(f)}
                  className={`px-2 py-1 rounded-md border text-[11px] font-mono inline-flex items-center gap-1.5 transition ${
                    checked
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white/90 border-amber-200 text-slate-600 hover:border-slate-400'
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

      {!done && onRefine && (
        <div className="mt-3 flex items-center gap-2">
          <div className="flex-1 flex items-center gap-2 h-8 rounded-lg border border-amber-200/90 bg-white px-2.5 focus-within:border-slate-900">
            <Sparkles size={13} className="text-amber-500 shrink-0" />
            <input
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void submitRefine()}
              disabled={refining || busy}
              placeholder={t('approval.refinePlaceholder')}
              className="flex-1 min-w-0 bg-transparent outline-none text-xs placeholder:text-slate-400"
            />
          </div>
          <button
            type="button"
            disabled={refining || busy || !feedback.trim()}
            onClick={() => void submitRefine()}
            className="h-8 px-3 rounded-lg border border-amber-300 bg-white text-xs font-medium text-amber-900 hover:bg-amber-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {refining ? <Loader2 size={12} className="animate-spin shrink-0" /> : <Sparkles size={12} className="shrink-0" />}
            <span>{refining ? t('approval.refining') : t('approval.refineBtn')}</span>
          </button>
        </div>
      )}

      {error && (
        <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-center gap-1.5 fade-up">
          <AlertTriangle size={13} className="shrink-0" /> <span className="break-all">{error}</span>
        </div>
      )}

      {done && hasGit && onCommit && (
        <div className="mt-3.5 pt-3 border-t border-emerald-200/80 flex items-center gap-2">
          {committedHash ? (
            <span className="text-xs text-emerald-800 font-mono flex items-center gap-1.5">
              <GitCommitHorizontal size={14} /> {t('approval.committed', { hash: committedHash })}
            </span>
          ) : (
            <>
              <input
                value={commitMsg}
                onChange={(e) => setCommitMsg(e.target.value)}
                placeholder={t('approval.commitPlaceholder')}
                className="flex-1 h-8 px-2.5 rounded-lg border border-emerald-200 bg-white text-xs font-mono outline-none focus:border-slate-900"
              />
              <button
                onClick={() => void submitCommit()}
                disabled={committing || !commitMsg.trim()}
                className="h-8 px-3 rounded-lg bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {committing ? <Loader2 size={13} className="animate-spin" /> : <GitCommitHorizontal size={13} />}
                <span>{committing ? t('approval.committing') : t('approval.commitBtn')}</span>
              </button>
            </>
          )}
        </div>
      )}

      {done && !hasGit && (
        <div className="mt-3 pt-2.5 border-t border-emerald-200/70 flex items-center justify-between gap-2 text-[11px] text-emerald-800/85">
          <span>{t('approval.noGitHint')}</span>
          {onGoRepoSettings && (
            <button type="button" onClick={onGoRepoSettings} className="font-medium text-emerald-900 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0">
              {t('approval.goRepoSettings')} <ArrowRight size={11} />
            </button>
          )}
        </div>
      )}

      <div className="mt-4 flex items-center justify-between gap-2">
        <div>
          {!done && onDiscard && (
            <button onClick={onDiscard} className="h-8 px-3 rounded-lg bg-white border border-slate-200 text-xs text-slate-500 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50/60 flex items-center gap-1.5 whitespace-nowrap shrink-0">
              <Trash2 size={13} /> {t('approval.discard')}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!done && (
            <>
              <button
                onClick={onApprove}
                disabled={refining || (files.length > 0 && activeFiles.length === 0)}
                className="h-8 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Check size={13} /> {t('approval.apply')}{multiFile && activeFiles.length < files.length ? ` (${activeFiles.length})` : ''}
              </button>
              <button
                onClick={onSandbox}
                disabled={busy || refining || (files.length > 0 && activeFiles.length === 0)}
                className="h-8 px-3.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-70"
              >
                {busy ? <Loader2 size={13} className="animate-spin text-blue-600" /> : <FlaskConical size={13} />}
                {busy ? t('approval.sandboxRunning') : t('approval.sandboxBtn')}
              </button>
            </>
          )}
          <button onClick={onRollback} disabled={!done} className="h-8 px-3.5 rounded-lg bg-white border border-rose-300 text-rose-500 text-xs hover:bg-rose-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60 disabled:hover:bg-white disabled:cursor-not-allowed">
            <Undo2 size={13} /> {t('approval.rollback')}
          </button>
        </div>
      </div>
    </section>
  )
}
