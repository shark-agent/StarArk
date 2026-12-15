import { useState } from 'react'
import { Tooltip } from './ui/Tooltip'
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  FolderGit2,
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  PlayCircle,
  Sparkles,
  X,
} from 'lucide-react'
import type { Agent, AuditLog, RepoItem, Task } from '../types/agent'
import type { RunningJob, Runtime } from '../App'
import AuditExportButton from './AuditExportButton'

interface Props {
  tasks: Task[]
  runningJobs: RunningJob[]
  runtime: Record<string, Runtime>
  agents: Agent[]
  repos: RepoItem[]
  activeRepoId?: string
  skillsCount: number
  globalAudit: { taskNo: string; log: AuditLog }[]
  onOpenTask: (taskId: string) => void
  onOpenRunningJob: (agentId: string) => void
  onSelectAgent?: (agentId: string) => void
  onCancelJob?: (jobId: string) => void
  onPickRepo?: (repoId: string) => void
  onNewTask: () => void
  onRemoveTask: (taskId: string) => void
  onOpenOnboarding: () => void
  onOpenSettings: () => void
}

type TaskTab = 'all' | 'running' | 'pending' | 'done'

export default function HomeView({
  tasks,
  runningJobs,
  runtime,
  agents,
  repos,
  activeRepoId,
  skillsCount,
  globalAudit,
  onOpenTask,
  onOpenRunningJob,
  onSelectAgent,
  onCancelJob,
  onPickRepo,
  onNewTask,
  onRemoveTask,
  onOpenOnboarding,
  onOpenSettings,
}: Props) {
  const [tab, setTab] = useState<TaskTab>('all')

  const runningTasks = tasks.filter((t) => {
    const r = runtime[t.id]
    return r?.sandbox === 'running' || (r?.phase === 'executed' && !r?.verified)
  })
  const pending = tasks.filter((t) => runtime[t.id]?.phase === 'awaiting' && runtime[t.id]?.sandbox !== 'running')
  const done = tasks.filter((t) => runtime[t.id]?.phase === 'executed' && runtime[t.id]?.verified)

  const totalRunning = runningJobs.length + runningTasks.length
  const totalAll = totalRunning + pending.length + done.length

  const showRunning = tab === 'all' || tab === 'running'
  const showPending = tab === 'all' || tab === 'pending'
  const showDone = tab === 'all' || tab === 'done'

  const renderTaskCard = (t: Task, mode: 'running' | 'pending' | 'done') => {
    const r = runtime[t.id]
    const del = t.files.reduce((s, f) => s + f.lines.filter((l) => l.type === 'del').length, 0)
    const add = t.files.reduce((s, f) => s + f.lines.filter((l) => l.type === 'add').length, 0)
    return (
      <div
        key={t.id}
        className="rounded-xl border border-slate-200 bg-white px-5 py-4 hover:border-slate-400 hover:shadow-sm transition flex items-center justify-between gap-4"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-mono text-slate-400 shrink-0">{t.no}</span>
            <span className="text-[14px] font-semibold text-slate-900 truncate">{t.title}</span>
            {mode === 'running' && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                <Loader2 size={10} className="animate-spin shrink-0" /> {r?.sandbox === 'running' ? '沙箱预演中' : '回归验证中'}
              </span>
            )}
            {mode === 'pending' && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
                待确认
              </span>
            )}
            {mode === 'done' && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                <CheckCircle2 size={10} className="shrink-0" /> 已执行生效
              </span>
            )}
            {r?.committedHash && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-mono inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                <GitCommitHorizontal size={10} className="shrink-0" /> {r.committedHash}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex items-center gap-4 text-xs text-slate-500 flex-wrap">
            <span className="font-mono flex items-center gap-1"><GitBranch size={12} /> {t.repo} · {t.branch}</span>
            <span>改动 {t.files.length} 个文件 (<span className="text-rose-500">-{del}</span>, <span className="text-emerald-600">+{add}</span>)</span>
            <span className="truncate">{t.executor}</span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => onOpenTask(t.id)}
            className={`h-8 px-3.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
              mode === 'done'
                ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                : 'bg-slate-900 text-white hover:bg-slate-700'
            }`}
          >
            <span>{mode === 'done' ? '查看 / 回滚' : '审查 Diff'}</span>
            <ArrowRight size={13} />
          </button>
          <Tooltip content="移除此记录">
            <button
              onClick={() => onRemoveTask(t.id)}
              aria-label="移除任务记录"
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50"
            >
              <X size={14} />
            </button>
          </Tooltip>
        </div>
      </div>
    )
  }

  return (
    <main className="flex-1 min-w-0 overflow-y-auto bg-white">
      <div className="max-w-[1040px] mx-auto px-8 py-7 space-y-6 fade-up">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-[20px] font-bold text-slate-900 tracking-tight">工作台总览</h1>
            <p className="mt-1 text-xs text-slate-500">
              {repos.length > 0
                ? `正在监听 ${repos.length} 个本地项目 · ${agents.length} 个常驻代理就绪`
                : '尚未接入本地项目，请先选择项目文件夹或配置模型供应商'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <AuditExportButton entries={globalAudit} />
            <button onClick={onOpenSettings} className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0">
              <Cpu size={13} /> 模型与设置
            </button>
            <button onClick={onOpenOnboarding} className="h-8 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0">
              <FolderPlus size={13} /> 接入本地项目
            </button>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-3.5">
          <button onClick={() => setTab('running')} className="text-left rounded-xl border border-blue-200 bg-blue-50/40 px-4 py-3.5 hover:border-blue-300 transition">
            <div className="text-[11px] text-blue-700">正在运行</div>
            <div className="mt-1 text-2xl font-bold text-blue-900 font-mono">{totalRunning}</div>
            <div className="mt-1 text-[11px] text-blue-700/80">{totalRunning > 0 ? '分析或沙箱校验中' : '当前无后台运行中任务'}</div>
          </button>
          <button onClick={() => setTab('pending')} className="text-left rounded-xl border border-amber-200 bg-amber-50/40 px-4 py-3.5 hover:border-amber-300 transition">
            <div className="text-[11px] text-amber-800">待确认补丁</div>
            <div className="mt-1 text-2xl font-bold text-amber-900 font-mono">{pending.length}</div>
            <div className="mt-1 text-[11px] text-amber-700">{pending.length > 0 ? '等待人工审查应用' : '暂无待拍板任务'}</div>
          </button>
          <button onClick={() => setTab('done')} className="text-left rounded-xl border border-emerald-200 bg-emerald-50/40 px-4 py-3.5 hover:border-emerald-300 transition">
            <div className="text-[11px] text-emerald-700">已完成生效</div>
            <div className="mt-1 text-2xl font-bold text-emerald-900 font-mono">{done.length}</div>
            <div className="mt-1 text-[11px] text-emerald-700/80">可随时点开回滚或提交</div>
          </button>
          <div className="rounded-xl border border-slate-200 bg-[#FBFBFC] px-4 py-3.5">
            <div className="text-[11px] text-slate-500">项目与技能</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 font-mono">{repos.length} <span className="text-xs font-normal text-slate-400">项目</span> / {skillsCount} <span className="text-xs font-normal text-slate-400">技能</span></div>
            <div className="mt-1 text-[11px] text-slate-500">{repos.length > 0 ? '工作区已就绪' : '等待接入项目'}</div>
          </div>
        </div>

        <section>
          <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 gap-0.5">
              {(
                [
                  { k: 'all', l: `全部任务 (${totalAll})` },
                  { k: 'running', l: `运行中 (${totalRunning})` },
                  { k: 'pending', l: `待确认 (${pending.length})` },
                  { k: 'done', l: `已完成 (${done.length})` },
                ] as const
              ).map((it) => (
                <button
                  key={it.k}
                  onClick={() => setTab(it.k)}
                  className={`px-3 h-7 rounded-md text-xs transition whitespace-nowrap ${
                    tab === it.k ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {it.l}
                </button>
              ))}
            </div>
            {repos.length > 0 && (
              <button onClick={onNewTask} className="h-7 px-3 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700 flex items-center gap-1 whitespace-nowrap">
                发起新任务 <ArrowRight size={12} />
              </button>
            )}
          </div>

          {repos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-[#FBFBFC] px-6 py-8 flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-slate-900">先选择一个本地项目文件夹</div>
                <div className="text-xs text-slate-500 mt-1">支持已初始化的 Git 仓库，也支持尚未初始化 Git 的普通项目目录。</div>
              </div>
              <button onClick={onOpenOnboarding} className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700 flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <FolderPlus size={14} /> 选择项目文件夹
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {showRunning &&
                runningJobs.map((j) => (
                  <div key={j.id} className="rounded-xl border border-blue-200 bg-blue-50/30 px-5 py-4 flex items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <Loader2 size={14} className="animate-spin text-blue-600 shrink-0" />
                        <span className="text-[14px] font-semibold text-slate-900 truncate min-w-0">{j.agentName} · {j.instruction || '项目分析任务'}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium whitespace-nowrap shrink-0">运行中</span>
                      </div>
                      <div className="mt-1.5 text-xs text-slate-600 flex items-center gap-3 flex-wrap">
                        <span className="font-mono shrink-0">{j.repoName}</span>
                        <span className="min-w-0 truncate">{j.progress}</span>
                        <span className="text-slate-400 font-mono whitespace-nowrap shrink-0">开始于 {j.startedAt}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {onCancelJob && (
                        <button
                          onClick={() => onCancelJob(j.id)}
                          className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 whitespace-nowrap shrink-0"
                        >
                          取消
                        </button>
                      )}
                      <button onClick={() => onOpenRunningJob(j.agentId)} className="h-8 px-3.5 rounded-lg border border-blue-200 bg-white text-xs text-blue-700 hover:bg-blue-50 flex items-center gap-1 whitespace-nowrap shrink-0">
                        查看进度 <ArrowRight size={13} />
                      </button>
                    </div>
                  </div>
                ))}

              {showRunning && runningTasks.map((t) => renderTaskCard(t, 'running'))}
              {showPending && pending.map((t) => renderTaskCard(t, 'pending'))}
              {showDone && done.map((t) => renderTaskCard(t, 'done'))}

              {((tab === 'all' && totalAll === 0) ||
                (tab === 'running' && totalRunning === 0) ||
                (tab === 'pending' && pending.length === 0) ||
                (tab === 'done' && done.length === 0)) && (
                <div className="rounded-xl border border-slate-200 bg-[#FBFBFC] px-5 py-6 text-center text-xs text-slate-500">
                  {tab === 'running'
                    ? '当前没有正在运行中的任务'
                    : tab === 'pending'
                      ? '当前没有待确认补丁'
                      : tab === 'done'
                        ? '还没有已执行生效的任务记录'
                        : '暂无任务记录，点击上方「发起新任务」或左侧任意常驻代理开始执行'}
                </div>
              )}
            </div>
          )}
        </section>

        <div className="grid grid-cols-2 gap-4">
          <section className="rounded-xl border border-slate-200 p-4">
            <h3 className="text-[13px] font-semibold text-slate-900 flex items-center gap-1.5 mb-3">
              <PlayCircle size={14} className="text-blue-600" /> 常驻编码代理 ({agents.length})
            </h3>
            <div className="space-y-2.5">
              {agents.map((a) => {
                const isRunning = runningJobs.some((j) => j.agentId === a.id)
                const isPending = !isRunning && pending.some((t) => t.agentId === a.id)
                return (
                  <button
                    key={a.id}
                    onClick={() => (isRunning ? onOpenRunningJob(a.id) : onSelectAgent ? onSelectAgent(a.id) : onOpenTask(a.taskId))}
                    className="w-full text-left flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 hover:bg-slate-100 transition gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800">{a.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {isRunning ? '正在分析源码并生成补丁…' : isPending ? '有待确认补丁等待处理' : a.desc}
                      </div>
                    </div>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 ${
                        isRunning
                          ? 'bg-blue-100 text-blue-700 font-medium'
                          : isPending
                            ? 'bg-amber-100 text-amber-800 font-medium'
                            : 'text-slate-400'
                      }`}
                    >
                      {isRunning ? '运行中' : isPending ? '待确认' : '就绪'}
                    </span>
                  </button>
                )
              })}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 p-4">
            <h3 className="text-[13px] font-semibold text-slate-900 flex items-center gap-1.5 mb-3">
              <FolderGit2 size={14} className="text-emerald-600" /> 已绑定本地项目 ({repos.length})
            </h3>
            {repos.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">尚未绑定本地项目</div>
            ) : (
              <div className="space-y-2.5">
                {repos.map((r) => {
                  const isActive = r.id === activeRepoId || (!activeRepoId && repos[0]?.id === r.id)
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onPickRepo?.(r.id)}
                      className={`w-full text-left flex items-center justify-between px-3 py-2 rounded-lg border transition gap-2 ${
                        isActive ? 'bg-white border-slate-900 shadow-sm' : 'bg-slate-50 border-transparent hover:bg-slate-100'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-semibold text-slate-800 flex items-center gap-1.5">
                          <span>{r.name}</span>
                          <span className="text-slate-400 font-normal">({r.branch})</span>
                          {isActive && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 text-white font-sans font-medium">当前</span>}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate font-mono">{r.path}</div>
                      </div>
                      <span className="text-[11px] text-emerald-600 shrink-0 flex items-center gap-1 whitespace-nowrap"><Sparkles size={11} /> {r.status}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  )
}
