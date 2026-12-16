import { Code2, Plus } from 'lucide-react'
import type { Task } from '../types/agent'
import type { TaskStatus } from './StatusBadge'

const tag: Record<TaskStatus, { label: string; cls: string }> = {
  idle: { label: '新会话', cls: 'border-slate-200 bg-slate-100 text-slate-600' },
  running: { label: '跑测中', cls: 'border-blue-200 bg-blue-50 text-blue-700' },
  pending: { label: '待确认应用', cls: 'border-amber-300 bg-amber-50 text-amber-700' },
  done: { label: '已执行生效', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
}

export default function TaskHeader({ task, status, onNewScan }: { task: Task; status: TaskStatus; onNewScan?: () => void }) {
  const t = tag[status]
  return (
    <section className="flex items-start justify-between gap-4">
      <div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-[19px] font-bold text-slate-900 tracking-tight">任务 {task.no}: {task.title}</h1>
          <span className={`inline-flex items-center h-6 px-2 rounded-md border text-[11px] font-medium ${t.cls}`}>{t.label}</span>
          <span className="inline-flex items-center gap-1 h-6 px-2 rounded-md border border-slate-200 bg-slate-50 text-[11px] text-slate-600">
            <Code2 size={11} />{task.tag}
          </span>
        </div>
        <div className="mt-1.5 text-xs text-slate-500">
          触发来源: {task.trigger} <span className="mx-2 text-slate-300">|</span> 执行代理: {task.executor}
        </div>
      </div>
      {onNewScan && (
        <button onClick={onNewScan} className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap shrink-0">
          <Plus size={13} /> 新建扫描任务
        </button>
      )}
    </section>
  )
}
