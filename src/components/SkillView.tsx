import { useState } from 'react'
import { ArrowRight, CheckCircle2, Loader2, Play, Power, SendHorizontal, ShieldCheck, Terminal, Trash2 } from 'lucide-react'
import type { SecurityLevel, Skill } from '../types/agent'
import { Switch } from './ui/Controls'

interface Props {
  skill: Skill
  securityLevel: SecurityLevel
  savedAt: string
  hasRepo: boolean
  modelReady: boolean
  onUpdate: (id: string, patch: Partial<Skill>) => void
  onDelete: (id: string) => void
  onUseSkill: (skill: Skill) => void
  onTestCommand: (cmd: string) => Promise<{ ok: boolean; exitCode: number; durationMs: number; output: string }>
  onRefineWithAi: (skill: Skill, extraReq: string) => Promise<{ ok: boolean; message: string; patch?: Partial<Skill> }>
}

const tabs = ['模板配置与红线', '真实复用记录'] as const
type Tab = (typeof tabs)[number]

const workflowFocusOptions: { id: Skill['agentId']; label: string }[] = [
  { id: 'feature', label: '功能开发' },
  { id: 'ci', label: '缺陷与构建' },
  { id: 'pr', label: '代码审查' },
  { id: 'deps', label: '重构整理' },
]

export default function SkillView({
  skill,
  securityLevel,
  savedAt,
  hasRepo,
  modelReady,
  onUpdate,
  onDelete,
  onUseSkill,
  onTestCommand,
  onRefineWithAi,
}: Props) {
  const [tab, setTab] = useState<Tab>('模板配置与红线')
  const [testingCmd, setTestingCmd] = useState(false)
  const [cmdResult, setCmdResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [refineInput, setRefineInput] = useState('')
  const [refining, setRefining] = useState(false)
  const [refineLog, setRefineLog] = useState<{ ok: boolean; text: string }[]>([])

  const runCmdCheck = async () => {
    if (testingCmd) return
    if (!hasRepo) {
      setCmdResult({ ok: false, text: '请先接入本地项目后再测试校验命令' })
      return
    }
    if (!skill.sandboxCmd.trim()) {
      setCmdResult({ ok: false, text: '请先填写默认校验命令' })
      return
    }
    setTestingCmd(true)
    setCmdResult(null)
    try {
      const res = await onTestCommand(skill.sandboxCmd.trim())
      setCmdResult({
        ok: res.ok,
        text: `${res.ok ? '命令通过' : '命令失败'} (exitCode=${res.exitCode} · ${res.durationMs}ms)${res.output ? `\n${res.output.slice(0, 260)}` : ''}`,
      })
    } finally {
      setTestingCmd(false)
    }
  }

  const submitRefine = async () => {
    const q = refineInput.trim()
    if (!q || refining) return
    setRefining(true)
    try {
      const res = await onRefineWithAi(skill, q)
      if (res.ok && res.patch) {
        onUpdate(skill.id, res.patch)
        setRefineLog((prev) => [...prev, { ok: true, text: `已根据「${q}」通过模型更新指令模板与编码红线。` }])
        setRefineInput('')
      } else {
        setRefineLog((prev) => [...prev, { ok: false, text: res.message }])
      }
    } finally {
      setRefining(false)
    }
  }

  const injectedPreview = [
    `[已套用复用技能：${skill.name}]`,
    skill.constraints.trim() ? `编码红线与约束：${skill.constraints.trim()}` : '',
    `单次修改最多涉及 ${skill.maxFiles} 个文件。`,
    skill.keepAssertions ? '严禁为了通过校验而删除、注释或放宽原有测试断言或类型检查。' : '',
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <div className="flex-1 min-w-0 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden">
      <main className="flex-1 min-w-0 lg:overflow-y-auto bg-white">
        <div key={skill.id} className="max-w-[780px] mx-auto px-4 sm:px-7 py-5 sm:py-6 space-y-5 fade-up">
          <section className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-[19px] font-bold text-slate-900">技能：</span>
              <input
                aria-label="技能名称"
                value={skill.name}
                onChange={(e) => onUpdate(skill.id, { name: e.target.value })}
                className="text-[19px] font-bold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-slate-900 outline-none px-0.5 min-w-[220px]"
              />
              <span
                className={`h-6 px-2 rounded-md border text-[11px] font-medium inline-flex items-center whitespace-nowrap shrink-0 ${
                  skill.enabled ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-100 border-slate-200 text-slate-500'
                }`}
              >
                {skill.enabled ? '已启用 · 输入框 / 唤起' : '已停用'}
              </span>
              <span className="h-6 px-2 rounded-md border border-slate-200 bg-slate-50 text-[11px] text-slate-600 inline-flex items-center whitespace-nowrap shrink-0">
                已复用 {skill.runCount} 次
              </span>
              {savedAt && <span className="ml-auto text-[11px] text-emerald-600 font-mono">已自动保存 · {savedAt}</span>}
            </div>
            <input
              aria-label="技能简述"
              value={skill.desc}
              onChange={(e) => onUpdate(skill.id, { desc: e.target.value })}
              placeholder="一句话说明此技能适用场景..."
              className="w-full text-xs text-slate-500 bg-transparent border-b border-transparent hover:border-slate-200 focus:border-slate-400 outline-none py-0.5"
            />
          </section>

          <section className="border border-slate-200 rounded-xl bg-white overflow-hidden">
            <div className="flex items-end px-4 pt-3 border-b border-slate-200">
              {tabs.map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`mr-6 pb-2.5 text-xs -mb-px border-b-2 transition whitespace-nowrap ${
                    tab === t ? 'border-[#4268E8] text-[#4268E8] font-semibold' : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  {t === '真实复用记录' ? `${t} (${skill.runs.length})` : t}
                </button>
              ))}
            </div>

            <div className="p-4">
              {tab === '模板配置与红线' && (
                <div className="space-y-4">
                  <div>
                    <div className="text-[11px] font-medium text-slate-500 mb-1.5">任务侧重类型（套用后将作为上下文偏好注入对话）</div>
                    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 gap-0.5 flex-wrap">
                      {workflowFocusOptions.map((ag) => (
                        <button
                          key={ag.id}
                          type="button"
                          onClick={() => onUpdate(skill.id, { agentId: ag.id })}
                          className={`px-3 h-7 rounded-md text-xs transition whitespace-nowrap ${
                            skill.agentId === ag.id ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {ag.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="block">
                    <span className="text-[11px] font-medium text-slate-500">复用指令模板（套用后自动填入任务目标输入框）</span>
                    <textarea
                      rows={3}
                      value={skill.promptTemplate}
                      onChange={(e) => onUpdate(skill.id, { promptTemplate: e.target.value })}
                      placeholder="描述这套工作流要让编码模型做什么..."
                      className="mt-1 w-full p-2.5 rounded-lg border border-slate-200 text-xs leading-relaxed outline-none focus:border-slate-900 resize-y"
                    />
                  </label>

                  <label className="block">
                    <span className="text-[11px] font-medium text-slate-500">编码红线与约束（真实注入模型 System Prompt 中执行）</span>
                    <textarea
                      rows={2}
                      value={skill.constraints}
                      onChange={(e) => onUpdate(skill.id, { constraints: e.target.value })}
                      placeholder="例如：优先修复根因而非使用 any；保持对外接口兼容。"
                      className="mt-1 w-full p-2.5 rounded-lg border border-slate-200 text-xs leading-relaxed outline-none focus:border-slate-900 resize-y"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-[11px] font-medium text-slate-500">默认预置校验命令（可选）</span>
                      <input
                        value={skill.sandboxCmd}
                        onChange={(e) => onUpdate(skill.id, { sandboxCmd: e.target.value })}
                        placeholder="例如: npx tsc --noEmit"
                        className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-900"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-medium text-slate-500">单次最多读取/改动文件数</span>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={skill.maxFiles}
                        onChange={(e) => onUpdate(skill.id, { maxFiles: Math.min(8, Math.max(1, Number(e.target.value) || 4)) })}
                        className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-900"
                      />
                    </label>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2">
                      <span className="text-xs text-slate-700">严禁模型为了通过检查而删除或放宽原有测试断言</span>
                      <Switch checked={skill.keepAssertions} onChange={(v) => onUpdate(skill.id, { keepAssertions: v })} label="严禁放宽断言" />
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2">
                      <span className="text-xs text-slate-700">套用此技能时默认开启「先对齐再动手」协作确认</span>
                      <Switch checked={Boolean(skill.debate)} onChange={(v) => onUpdate(skill.id, { debate: v })} label="默认开启先对齐再动手" />
                    </div>
                  </div>
                </div>
              )}

              {tab === '真实复用记录' && (
                <div className="space-y-2">
                  {skill.runs.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 bg-[#FBFBFC] px-4 py-6 text-center text-xs text-slate-500">
                      尚未通过此技能发起过任务，点击下方「在对话中套用此技能」即可真实套用并留档。
                    </div>
                  ) : (
                    skill.runs.map((r) => (
                      <div key={r.id} className="flex items-center justify-between px-3 py-2.5 rounded-lg border border-slate-100 bg-slate-50/70 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                          <span className="font-mono text-slate-400 shrink-0">{r.taskNo}</span>
                          <span className="font-medium text-slate-800 truncate">{r.title}</span>
                        </div>
                        <div className="text-slate-400 font-mono whitespace-nowrap shrink-0">{r.duration} · {r.time}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-[#FBFBFC] px-5 py-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <span className="text-xs text-slate-500">所有约束已接入编码执行器，在发起任务套用本技能时实时生效</span>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {!skill.builtin && (
                  <button
                    onClick={() => onDelete(skill.id)}
                    className="h-8 px-3 rounded-lg border border-rose-200 bg-white text-xs text-rose-600 hover:bg-rose-50 flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Trash2 size={13} className="shrink-0" /> <span>删除技能</span>
                  </button>
                )}
                <button
                  onClick={() => onUpdate(skill.id, { enabled: !skill.enabled })}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Power size={13} className="shrink-0" /> <span>{skill.enabled ? '停用技能' : '重新启用'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void runCmdCheck()}
                  disabled={testingCmd}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {testingCmd ? <Loader2 size={13} className="animate-spin shrink-0" /> : <Terminal size={13} className="shrink-0" />}
                  <span>测试校验命令</span>
                </button>
                <button
                  type="button"
                  disabled={!skill.enabled}
                  onClick={() => onUseSkill(skill)}
                  className="h-8 px-4 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 shadow-xs transition"
                >
                  <Play size={12} className="shrink-0" />
                  <span>在对话中套用此技能</span>
                  <ArrowRight size={13} className="shrink-0" />
                </button>
              </div>
            </div>
            {cmdResult && (
              <pre
                className={`rounded-lg border px-3 py-2 text-[11px] font-mono whitespace-pre-wrap break-all ${
                  cmdResult.ok ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {cmdResult.text}
              </pre>
            )}
          </section>
        </div>
      </main>

      <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-slate-200/80 bg-white flex flex-col">
        <div className="px-4 h-12 flex items-center justify-between border-b border-slate-100">
          <h2 className="text-[13px] font-semibold text-slate-900">真实注入预览与复用记录</h2>
          <span className="inline-flex items-center gap-1 text-[10px] text-blue-700 bg-blue-50 border border-slate-200 rounded px-1.5 py-0.5 whitespace-nowrap shrink-0">
            <ShieldCheck size={11} /> {securityLevel} 策略
          </span>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-700">实时注入模型的 System Prompt 片段</div>
            <pre className="text-[11px] font-mono text-slate-600 whitespace-pre-wrap leading-relaxed">{injectedPreview}</pre>
          </div>

          <div>
            <div className="text-[11px] font-semibold text-slate-500 mb-2">最近复用记录 ({skill.runs.length})</div>
            {skill.runs.length === 0 ? (
              <div className="text-xs text-slate-400">暂无复用执行记录</div>
            ) : (
              <ol>
                {skill.runs.map((r, i) => (
                  <li key={r.id} className="relative pl-6 pb-4">
                    {i < skill.runs.length - 1 && <span className="absolute left-[4px] top-4 bottom-0 w-px bg-slate-200" />}
                    <span className="absolute left-0 top-[5px] w-[9px] h-[9px] rounded-full bg-emerald-500" />
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">{r.taskNo} 已生成</span>
                      <span className="text-[10px] font-mono text-slate-400">{r.time}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{r.title} · 耗时 {r.duration}</div>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {refineLog.map((m, i) => (
            <div
              key={i}
              className={`rounded-lg border px-3 py-2 text-xs fade-up ${
                m.ok ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              {m.text}
            </div>
          ))}
        </div>

        <div className="border-t border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2 h-9 rounded-lg border border-slate-200 bg-white px-2.5 focus-within:border-slate-400">
            <input
              value={refineInput}
              onChange={(e) => setRefineInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void submitRefine()}
              disabled={refining}
              placeholder={modelReady ? '输入要求，由模型润色技能模板...' : '配置模型后可用 AI 润色模板...'}
              className="flex-1 min-w-0 bg-transparent outline-none text-[11.5px] placeholder:text-slate-400"
            />
            <button onClick={() => void submitRefine()} disabled={refining || !refineInput.trim()} aria-label="AI 润色技能模板">
              {refining ? <Loader2 size={14} className="animate-spin text-blue-600" /> : <SendHorizontal size={14} className={refineInput.trim() ? 'text-blue-600' : 'text-slate-300'} />}
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}
