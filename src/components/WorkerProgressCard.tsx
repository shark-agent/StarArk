import { useEffect, useState } from 'react'
import type { ToolTraceItem } from '../types/agent'
import { useI18n } from '../i18n'

export default function WorkerProgressCard({ trace }: { trace: ToolTraceItem }) {
  const { t } = useI18n()
  const labels = {
    queued: t('worker.queued'),
    running: t('worker.running'),
    completed: t('worker.completed'),
    failed: t('worker.failed'),
    retrying: t('worker.retrying'),
    cancelled: t('worker.cancelled'),
  }
  const worker = trace.worker!
  const [now, setNow] = useState(Date.now())
  const active = ['running', 'retrying'].includes(worker.state)
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [active])
  const elapsed = trace.durationMs ?? (worker.startedAt ? Math.max(0, now - worker.startedAt) : 0)
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]" aria-label={trace.label}>
      <div className="flex justify-between gap-2 items-center">
        <strong className="text-slate-900">{trace.label}</strong>
        <span role="status" className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${active ? 'bg-[#EEF2FF] text-[#4268E8]' : worker.state === 'failed' ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>
          {labels[worker.state]} · {(elapsed / 1000).toFixed(1)}s · {t('worker.attempt', { attempt: worker.attempt })}
        </span>
      </div>
      <progress className="w-full h-1.5 accent-[#4268E8] rounded-full" value={worker.progress} max={100} aria-label={t('worker.progressAria')} />
      <div className="text-slate-500 break-all">{t('worker.scope', { progress: worker.progress, scope: worker.scope.join(', ') })}</div>
      {worker.summary && <p className="whitespace-pre-wrap text-slate-700">{worker.summary}</p>}
      {worker.error && <p className="whitespace-pre-wrap text-rose-600">{worker.error}</p>}
    </article>
  )
}
