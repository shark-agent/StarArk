import { useEffect, useRef, useState } from 'react'
import { MessageSquareQuote, Mic, SendHorizontal } from 'lucide-react'
import type { AuditKind, AuditLog, Phase, SecurityLevel } from '../types/agent'
import type { Note } from '../App'
import { KbdK, Switch } from './ui/Controls'

const kindDot: Record<AuditKind, string> = {
  auto: 'bg-emerald-500',
  sandbox: 'bg-emerald-500',
  verify: 'bg-emerald-500',
  human: 'bg-amber-400 ring-4 ring-amber-100',
  rollback: 'bg-rose-400',
}

const secLabel: Record<SecurityLevel, string> = {
  L1: 'L1 只读建议 · 人工写入',
  L2: 'L2 受控写入 · 仅工作区',
  L3: 'L3 自动提交分支 · Push 需确认',
}

interface Props {
  audit: AuditLog[]
  phase: Phase
  verified: boolean
  skillName: string
  saved: boolean
  onToggleSave: (on: boolean) => void
  notes: Note[]
  onAsk: (q: string) => void
  taskKey: string
  securityLevel: SecurityLevel
}

export default function AuditPanel({ audit, phase, verified, skillName, saved, onToggleSave, notes, onAsk, taskKey, securityLevel }: Props) {
  const [text, setText] = useState('')
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => { setText('') }, [taskKey])
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, [audit.length, notes.length, taskKey])

  const submit = () => {
    const q = text.trim()
    if (!q) return
    onAsk(q)
    setText('')
  }
  const showPlaceholder = !(phase === 'executed' && verified)

  return (
    <aside className="w-[320px] shrink-0 border-l border-slate-200/80 bg-white flex flex-col">
      <div className="px-4 h-12 flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-slate-900">权限与审计追踪</h2>
        <span className="text-[10px] text-slate-600 bg-slate-100 border border-slate-200 rounded-md px-1.5 py-0.5 whitespace-nowrap">{secLabel[securityLevel]}</span>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pt-3 pb-2">
        <ol>
          {audit.map((a, i) => (
            <li key={a.id} className="relative pl-6 pb-5 fade-up">
              {(i < audit.length - 1 || showPlaceholder) && <span className="absolute left-[4px] top-4 bottom-0 w-px bg-slate-200" />}
              <span className={`absolute left-0 top-[5px] w-[9px] h-[9px] rounded-full ${kindDot[a.kind]}`} />
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-semibold text-slate-900">{a.title}</span>
                <span className="text-[10px] font-mono text-slate-400 shrink-0">{a.time}</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{a.desc}</div>
              <div className="text-[10px] text-slate-400 mt-0.5">{a.actor}</div>
            </li>
          ))}
          {showPlaceholder && (
            <li className="relative pl-6 pb-2">
              <span className="absolute left-0 top-[5px] w-[9px] h-[9px] rounded-full border-2 border-slate-300 bg-white" />
              <div className="text-[13px] font-semibold text-slate-500">合入后回归检查</div>
              <div className="text-[11px] text-slate-400 mt-0.5">待应用补丁后自动触发</div>
            </li>
          )}
        </ol>

        {notes.length > 0 && (
          <div className="mt-3 space-y-2.5 border-t border-dashed border-slate-200 pt-4">
            {notes.map((n) => (
              <div key={n.id} className="fade-up">
                <div className="text-[11px] text-slate-400 mb-1 truncate">你：{n.q}</div>
                <div className="flex gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs text-slate-800 leading-relaxed min-w-0 break-words">
                  <MessageSquareQuote size={13} className="mt-0.5 shrink-0 text-slate-400" /><span className="min-w-0 break-words">{n.a}</span>
                </div>
              </div>
            ))}
          </div>
        )}
        <div ref={bottom} />
      </div>

      <div className="px-4 pb-3 pt-2">
        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5">
          <div className="min-w-0 pr-2">
            <div className="text-[13px] font-semibold text-slate-900">保存为复用技能</div>
            <div className="text-[10px] text-slate-500 truncate">固化为「{skillName}」</div>
          </div>
          <Switch checked={saved} onChange={onToggleSave} label="保存为复用技能" />
        </div>
      </div>

      <div className="border-t border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2 h-9 rounded-lg border border-slate-200 bg-white px-2 focus-within:border-slate-400">
          <KbdK className="bg-slate-100" />
          <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && submit()} placeholder="追问代码决策或修改逻辑..." className="flex-1 min-w-0 bg-transparent outline-none text-[11.5px] placeholder:text-slate-400" />
          <Mic size={14} className="text-slate-400" />
          <button onClick={submit} aria-label="发送"><SendHorizontal size={14} className={text.trim() ? 'text-blue-600' : 'text-slate-300'} /></button>
        </div>
      </div>
    </aside>
  )
}
