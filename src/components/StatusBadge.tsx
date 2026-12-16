// 状态胶囊组件，用于展示任务的当前状态。
export type TaskStatus = 'idle' | 'running' | 'pending' | 'done'

const map: Record<TaskStatus, { label: string; cls: string; dot: string }> = {
  idle: { label: '新会话', cls: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
  running: { label: '运行中 (Active)', cls: 'bg-blue-50 text-blue-700 border-blue-200', dot: 'bg-blue-600 breathe' },
  pending: { label: '待确认', cls: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' },
  done: { label: '已完成', cls: 'bg-emerald-50 text-emerald-700 border-emerald-100', dot: 'bg-emerald-500' },
}

// 用于在顶部以胶囊形式展示任务的运行中、待确认或已完成状态。
export default function StatusBadge({ status }: { status: TaskStatus }) {
  const m = map[status]
  return (
    <span className={`inline-flex items-center gap-1.5 h-5 px-2 rounded-full border text-[11px] font-medium whitespace-nowrap shrink-0 ${m.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${m.dot}`} />
      {m.label}
    </span>
  )
}
