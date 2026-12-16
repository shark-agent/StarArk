import { useI18n, type I18nKey } from '../i18n'

// 状态胶囊组件，用于展示任务的当前状态。
export type TaskStatus = 'idle' | 'running' | 'pending' | 'done'

const map: Record<TaskStatus, { labelKey: I18nKey; cls: string; dot: string }> = {
  idle: { labelKey: 'status.idle', cls: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
  running: { labelKey: 'status.running', cls: 'bg-[#EEF2FF] text-[#4268E8] border-[#C7D2FE]', dot: 'bg-[#4268E8] breathe' },
  pending: { labelKey: 'status.pending', cls: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' },
  done: { labelKey: 'status.done', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
}

// 用于在顶部以胶囊形式展示任务的运行中、待确认或已完成状态。
export default function StatusBadge({ status }: { status: TaskStatus }) {
  const { t } = useI18n()
  const m = map[status]
  return (
    <span className={`inline-flex items-center gap-1.5 h-5 px-2 rounded-full border text-[11px] font-medium whitespace-nowrap shrink-0 ${m.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${m.dot}`} />
      {t(m.labelKey)}
    </span>
  )
}
