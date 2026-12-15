import { useState } from 'react'
import { Tooltip } from './ui/Tooltip'
import { Plus, Search, RefreshCw, Terminal, ShieldCheck, Zap, Package, Settings, LayoutDashboard, Loader2 } from 'lucide-react'
import type { Agent, Skill, ViewMode } from '../types/agent'

interface Props {
  view: ViewMode
  onNavigate: (v: ViewMode) => void
  agents: Agent[]
  activeTaskId: string
  runningAgentIds?: string[]
  pendingAgentIds?: string[]
  runningCount: number
  pendingCount: number
  onSelectAgent: (taskId: string) => void
  onRefreshAgents: () => void
  skills: Skill[]
  activeSkillId: string
  onSelectSkill: (id: string) => void
  onAddSkill: () => void
}

const dot = {
  running: 'bg-emerald-500',
  waiting: 'bg-blue-600',
  idle: 'bg-emerald-500',
}
const skIcon = { ci: Terminal, shield: ShieldCheck, zap: Zap, pkg: Package }

export default function LeftSidebar({
  view, onNavigate, agents, activeTaskId, runningAgentIds = [], pendingAgentIds = [], runningCount, pendingCount, onSelectAgent, onRefreshAgents,
  skills, activeSkillId, onSelectSkill, onAddSkill,
}: Props) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [sq, setSq] = useState('')
  const [spinning, setSpinning] = useState(false)
  const filteredSkills = skills.filter((s) => s.name.toLowerCase().includes(sq.toLowerCase()))

  const refresh = () => {
    setSpinning(true)
    onRefreshAgents()
    window.setTimeout(() => setSpinning(false), 500)
  }

  return (
    <aside className="w-[236px] shrink-0 border-r border-slate-200/80 bg-[#F7F8FA] flex flex-col">
      <div className="px-3 pt-3 flex-1 overflow-y-auto">
        <button
          onClick={() => onNavigate('home')}
          className={`w-full flex items-center gap-2 px-3 py-2 mb-3 rounded-lg border text-[13px] font-medium transition ${
            view === 'home'
              ? 'bg-white border-slate-900 text-slate-900 shadow-[0_0_0_2px_rgba(15,23,42,0.06)]'
              : 'bg-white/60 border-slate-200/70 text-slate-700 hover:bg-white'
          }`}
        >
          <LayoutDashboard size={15} className={view === 'home' ? 'text-slate-900' : 'text-slate-400'} />
          <span>工作台总览</span>
          <span className="ml-auto flex items-center gap-1">
            {runningCount > 0 && (
              <span className="text-[10px] font-semibold bg-blue-100 text-blue-700 rounded-full px-1.5 py-0.5">
                {runningCount}
              </span>
            )}
            {pendingCount > 0 && (
              <span className="text-[10px] font-semibold bg-amber-100 text-amber-800 rounded-full px-1.5 py-0.5">
                {pendingCount}
              </span>
            )}
          </span>
        </button>

        <div className="flex items-center px-1 mb-2 text-[13px] font-semibold text-slate-900">
          常驻代理
          <span className="ml-1.5 text-[10px] font-medium bg-slate-200/80 text-slate-600 rounded px-1.5">{agents.length}</span>
          <Tooltip content="刷新代理状态">
            <button onClick={refresh} aria-label="刷新代理状态" className="ml-auto text-slate-400 hover:text-slate-700 p-0.5 rounded">
              <RefreshCw size={13} className={spinning ? 'animate-spin text-blue-600' : ''} />
            </button>
          </Tooltip>
        </div>
        <div className="space-y-1.5">
          {agents.map((a) => {
            const active = view === 'task' && a.taskId === activeTaskId
            const isRunning = runningAgentIds.includes(a.id)
            const isPending = !isRunning && pendingAgentIds.includes(a.id)
            return (
              <button key={a.id} onClick={() => onSelectAgent(a.taskId)} className={`w-full text-left px-3 py-2 rounded-lg border bg-white transition ${active ? 'border-slate-900 shadow-[0_0_0_2px_rgba(15,23,42,0.06)]' : 'border-slate-200 hover:border-slate-300'}`}>
                <div className="flex items-center gap-2 min-w-0">
                  {isRunning ? (
                    <Loader2 size={12} className="animate-spin text-blue-600 shrink-0" />
                  ) : (
                    <span className={`w-2 h-2 rounded-full shrink-0 ${a.status === 'running' ? 'breathe' : ''} ${isPending ? 'bg-amber-500' : dot[a.status]}`} />
                  )}
                  <span className="text-[13px] font-semibold text-slate-900 truncate">{a.name}</span>
                  {isRunning && (
                    <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium whitespace-nowrap shrink-0">
                      运行中
                    </span>
                  )}
                  {isPending && (
                    <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium whitespace-nowrap shrink-0">
                      待确认
                    </span>
                  )}
                </div>
                <div className="mt-1 pl-4 text-[11px] text-slate-500 truncate">
                  {isRunning ? '正在分析源码并生成补丁…' : isPending ? '有补丁待审查 · 点击处理' : a.desc}
                </div>
              </button>
            )
          })}
        </div>

        <div className="flex items-center px-1 mt-4 mb-2 text-[13px] font-semibold text-slate-900">
          已沉淀技能
          <span className="ml-1.5 text-[10px] font-medium bg-slate-200/80 text-slate-600 rounded px-1.5">{skills.length}</span>
          <button onClick={() => { setSearchOpen((v) => !v); setSq('') }} aria-label="搜索技能" className="ml-auto text-slate-400 hover:text-slate-700"><Search size={13} /></button>
          <Tooltip content="新建或沉淀技能">
            <button onClick={onAddSkill} aria-label="沉淀新技能" className="ml-2 text-slate-400 hover:text-slate-700"><Plus size={14} /></button>
          </Tooltip>
        </div>
        {searchOpen && (
          <input value={sq} onChange={(e) => setSq(e.target.value)} placeholder="筛选技能..." className="w-full h-7 mb-2 px-2.5 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-slate-900" />
        )}
        <div className="space-y-1.5 pb-2">
          {filteredSkills.map((s) => {
            const Ic = skIcon[s.icon]
            const active = view === 'skill' && s.id === activeSkillId
            return (
              <button key={s.id} onClick={() => onSelectSkill(s.id)} className={`w-full text-left flex items-center gap-2.5 px-3 py-2 rounded-lg border bg-white transition ${active ? 'border-slate-900 shadow-[0_0_0_2px_rgba(15,23,42,0.06)]' : 'border-slate-200 hover:border-slate-300'} ${s.builtin ? '' : 'fade-up'}`}>
                <Ic size={15} className={active ? 'text-slate-900 shrink-0' : 'text-slate-500 shrink-0'} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-semibold text-slate-900 truncate">{s.name}</span>
                    {!s.enabled && <span className="text-[9px] text-slate-400 border border-slate-200 rounded px-1">停用</span>}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{s.desc}</div>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      <div className="px-3 pb-3 pt-2">
        <button onClick={onAddSkill} className="w-full h-9 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1">
          <Plus size={14} /> 沉淀新技能
        </button>
      </div>
      <button onClick={() => onNavigate('settings')} className={`h-14 border-t border-slate-200/80 flex items-center gap-2.5 px-3 text-left transition ${view === 'settings' ? 'bg-white' : 'hover:bg-slate-100/70'}`}>
        <span className="w-8 h-8 rounded-full bg-gradient-to-br from-slate-700 to-slate-900 text-white text-xs font-semibold grid place-items-center">张</span>
        <div className="min-w-0 leading-tight">
          <div className="text-[13px] font-semibold text-slate-900">开发者工作区</div>
          <div className="text-[11px] text-slate-500">Senior Engineer</div>
        </div>
        <Settings size={15} className={`ml-auto ${view === 'settings' ? 'text-slate-900' : 'text-slate-400'}`} />
      </button>
    </aside>
  )
}
