import { useState } from 'react'
import { Check, Loader2, ArrowRight } from 'lucide-react'
import type { PipelineStep, StepState } from '../types/agent'

const style: Record<StepState, { box: string; ring: string; sub: string }> = {
  done: { box: 'border-slate-200 bg-white', ring: 'bg-emerald-500 text-white', sub: 'text-slate-400' },
  running: { box: 'border-blue-600 bg-white shadow-[0_0_0_3px_rgba(37,99,235,0.10)]', ring: 'border-2 border-blue-600 text-blue-600', sub: 'text-slate-400' },
  pending: { box: 'border-amber-400 bg-amber-50/50', ring: 'border-2 border-amber-400', sub: 'text-amber-600' },
  todo: { box: 'border-slate-200 bg-slate-50', ring: 'border-2 border-slate-300', sub: 'text-slate-400' },
}

function Mark({ s }: { s: StepState }) {
  return (
    <span className={`w-[18px] h-[18px] rounded-full grid place-items-center shrink-0 ${style[s].ring}`}>
      {s === 'done' && <Check size={11} strokeWidth={3.5} />}
      {s === 'running' && <Loader2 size={10} className="animate-spin" />}
    </span>
  )
}

export default function AgentPipeline({ steps }: { steps: { step: PipelineStep; state: StepState }[] }) {
  const [sel, setSel] = useState<number | null>(null)
  const cur = sel === null ? null : steps[sel]
  return (
    <section>
      <div className="flex items-center gap-1.5">
        {steps.map(({ step, state }, i) => (
          <div key={step.key} className="flex items-center gap-1.5 flex-1 min-w-0">
            <button onClick={() => setSel(sel === i ? null : i)} className={`w-full h-[50px] rounded-xl border flex items-center gap-2 px-2.5 text-left transition hover:shadow-sm ${style[state].box} ${sel === i ? 'ring-2 ring-slate-200' : ''}`}>
              <Mark s={state} />
              <span className="min-w-0">
                <span className={`block text-xs font-semibold truncate ${state === 'todo' ? 'text-slate-400' : 'text-slate-900'}`}>{step.label}</span>
                <span className={`block text-[10.5px] truncate ${style[state].sub}`}>{state === 'pending' ? '待确认' : state === 'todo' ? '' : step.agentNo}</span>
              </span>
            </button>
            {i < steps.length - 1 && <ArrowRight size={12} className="text-slate-300 shrink-0" />}
          </div>
        ))}
      </div>
      {cur && (
        <div className="mt-3 rounded-lg bg-slate-50 border border-slate-100 px-3.5 py-2.5 text-[13px] text-slate-600 leading-relaxed fade-up">
          <span className="font-medium text-slate-800">{cur.step.label}</span>
          <span className="text-slate-400"> · {cur.step.agent}{cur.step.duration ? ` · 耗时 ${cur.step.duration}` : ''}</span>
          <div className="mt-0.5">{cur.step.detail}</div>
        </div>
      )}
    </section>
  )
}
