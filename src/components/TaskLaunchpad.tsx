import { useEffect, useState } from 'react'
import { Tooltip } from './ui/Tooltip'
import { AlertCircle, ArrowRight, Check, CheckCircle2, Cpu, FolderPlus, Layers, Loader2, Play, RefreshCw, ShieldAlert, Sparkles, Swords, Terminal, X, Zap } from 'lucide-react'
import type { Agent, RepoItem, Skill, Task, WorkbenchSettings } from '../types/agent'
import type { RunningJob } from '../App'
import { scanProjectFiles } from '../utils/desktopApi'
import { SelectMenu, Switch } from './ui/Controls'

interface Props {
  agent: Agent
  repo?: RepoItem
  settings: WorkbenchSettings
  skills: Skill[]
  preselectedSkillId?: string
  running: boolean
  activeJob?: RunningJob
  lastCompletedTask?: Task
  progressMsg: string
  errorMsg: string
  onOpenTask?: (taskId: string) => void
  onOpenSkill?: (skillId: string) => void
  onCancelJob?: (jobId: string) => void
  onClearPreselectedSkill?: () => void
  onOpenOnboarding: () => void
  onOpenSettings: () => void
  onLaunch: (params: {
    autoLocate: boolean
    targetFiles: string[]
    command: string
    instruction: string
    debate: boolean
    abCompare: boolean
    abProviderId: string
    abModel: string
    batchAudit: boolean
    skillId?: string
  }) => void
}

const defaultPresets: Record<string, { cmd: string; prompt: string; tip: string }> = {
  feature: {
    cmd: '',
    prompt: '描述你想开发的新功能（支持修改现有文件并自动新建组件/工具文件，例如：在右上角增加导出审计报告按钮，或新增一个快捷键说明弹窗）。',
    tip: '结合参考源码与项目结构，规划并生成可落盘的新增文件或功能改造 Diff',
  },
  ci: {
    cmd: 'npx tsc --noEmit',
    prompt: '先运行构建/测试命令捕获真实报错，再自动定位根因并生成最小修复补丁。',
    tip: '先在本地真实运行检查命令，再将报错与源码交给模型生成修复补丁',
  },
  pr: {
    cmd: '',
    prompt: '对所选源码与当前 Git 变更进行严格 Code Review，找出真实存在的边界空值、并发竞态、资源泄漏或逻辑缺陷。',
    tip: '读取本地 git diff 与真实文件内容，支持双模型互搏与全库体检拆解多张待办卡',
  },
  deps: {
    cmd: '',
    prompt: '审查所选文件中的重复逻辑、可维护性或过时写法，提出稳妥的重构补丁（保持现有行为不变）。',
    tip: '针对指定模块执行重构或全库技术债体检，支持 Worktree 影子沙箱预演',
  },
}

export default function TaskLaunchpad({
  agent,
  repo,
  settings,
  skills,
  preselectedSkillId,
  running,
  activeJob,
  lastCompletedTask,
  progressMsg,
  errorMsg,
  onOpenTask,
  onOpenSkill,
  onCancelJob,
  onClearPreselectedSkill,
  onOpenOnboarding,
  onOpenSettings,
  onLaunch,
}: Props) {
  const preset = defaultPresets[agent.id] ?? defaultPresets.pr
  const [files, setFiles] = useState<string[]>([])
  const [gitDiffLen, setGitDiffLen] = useState(0)
  const [scanning, setScanning] = useState(false)
  const [autoLocate, setAutoLocate] = useState(true)
  const [selectedFiles, setSelectedFiles] = useState<string[]>([])
  const [appliedSkillId, setAppliedSkillId] = useState<string>(preselectedSkillId ?? '')
  const [command, setCommand] = useState(preset.cmd)
  const [instruction, setInstruction] = useState('')

  const [debate, setDebate] = useState(false)
  const [abCompare, setAbCompare] = useState(false)
  const [batchAudit, setBatchAudit] = useState(false)

  const providersWithModels = settings.providers.filter((p) => p.enabled && p.models.length > 0)
  const [abProviderId, setAbProviderId] = useState(providersWithModels[0]?.id ?? '')
  const abProv = providersWithModels.find((p) => p.id === abProviderId) ?? providersWithModels[0]
  const [abModel, setAbModel] = useState(abProv?.models[1] ?? abProv?.models[0] ?? '')

  const enabledSkills = skills.filter((s) => s.enabled)
  const sortedSkills = [...enabledSkills].sort((a, b) => Number(b.agentId === agent.id) - Number(a.agentId === agent.id))
  const appliedSkill = enabledSkills.find((s) => s.id === appliedSkillId)

  const applySkillPreset = (sk: Skill) => {
    setAppliedSkillId(sk.id)
    setInstruction(sk.promptTemplate || preset.prompt)
    setCommand(sk.sandboxCmd || (agent.id === 'ci' ? preset.cmd : ''))
    if (sk.debate) {
      setDebate(true)
      setAbCompare(false)
      setBatchAudit(false)
    }
  }

  const clearSkillPreset = () => {
    setAppliedSkillId('')
    setCommand(preset.cmd)
    setInstruction('')
    setDebate(false)
    onClearPreselectedSkill?.()
  }

  useEffect(() => {
    if (preselectedSkillId) {
      const sk = enabledSkills.find((s) => s.id === preselectedSkillId)
      if (sk) {
        applySkillPreset(sk)
        return
      }
    }
    setAppliedSkillId('')
    setCommand(preset.cmd)
    setInstruction('')
    setBatchAudit(false)
  }, [agent.id, preselectedSkillId])

  useEffect(() => {
    if (abProv && !abProv.models.includes(abModel)) {
      setAbModel(abProv.models[0] ?? '')
    }
  }, [abProv?.id])

  const loadFiles = async (repoPath: string) => {
    setScanning(true)
    try {
      const res = await scanProjectFiles(repoPath)
      if (res.ok) {
        setFiles(res.files)
        setGitDiffLen(res.gitDiff.length)
      }
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => {
    if (repo?.path) void loadFiles(repo.path)
    else {
      setFiles([])
      setSelectedFiles([])
    }
  }, [repo?.path])

  const route = agent.id === 'pr' ? settings.routes.review : settings.routes.coding
  const prov = settings.providers.find((p) => p.id === route.providerId && p.enabled)
  const modelReady = Boolean(prov && route.model && (prov.isLocal || prov.apiKey.trim()))

  const toggleFile = (f: string) => {
    setSelectedFiles((prev) => (prev.includes(f) ? prev.filter((x) => x !== f) : prev.length >= 8 ? [...prev.slice(1), f] : [...prev, f]))
  }

  if (!repo) {
    return (
      <main className="flex-1 min-w-0 overflow-y-auto bg-white flex items-center justify-center p-8">
        <div className="max-w-[520px] w-full rounded-2xl border border-slate-200 bg-[#FBFBFC] p-7 text-center space-y-4 fade-up">
          <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 grid place-items-center mx-auto text-blue-600">
            <FolderPlus size={22} />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">{agent.name} · 尚未接入项目</h2>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              请先选择一个本地项目文件夹，工作台才能读取真实源码、运行检查并调用你的模型生成补丁。
            </p>
          </div>
          <button onClick={onOpenOnboarding} className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap">
            <FolderPlus size={14} /> 选择本地项目文件夹
          </button>
        </div>
      </main>
    )
  }

  return (
    <main className="flex-1 min-w-0 overflow-y-auto bg-white">
      <div className="max-w-[780px] mx-auto px-7 py-5 space-y-3.5 fade-up">
        <section className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[19px] font-bold text-slate-900">{agent.name}</h1>
              <span className="h-5 px-2 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-600 inline-flex items-center">
                {repo.name} · {repo.branch}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500">{preset.tip}</p>
          </div>
          <button onClick={() => void loadFiles(repo.path)} disabled={scanning || running} className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0">
            <RefreshCw size={12} className={scanning ? 'animate-spin' : ''} /> 刷新目录文件
          </button>
        </section>

        <section className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 ${modelReady ? 'border-slate-200 bg-[#FBFBFC]' : 'border-amber-300 bg-amber-50/60'}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <Cpu size={15} className={modelReady ? 'text-slate-600 shrink-0' : 'text-amber-600 shrink-0'} />
            <div className="text-xs min-w-0">
              {modelReady ? (
                <span className="text-slate-700">
                  当前主力模型：<b className="font-mono text-slate-900">{prov?.name} / {route.model}</b>（强度：{route.strength}）
                </span>
              ) : (
                <span className="text-amber-900 font-medium">尚未配置可用模型或 API Key，请先在设置中心配置并选择模型</span>
              )}
            </div>
          </div>
          <button onClick={onOpenSettings} className="h-7 px-2.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0">
            配置模型路由
          </button>
        </section>

        {running && activeJob && (
          <section className="rounded-xl border border-blue-200 bg-blue-50/50 px-5 py-4 space-y-2 fade-up">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 size={15} className="animate-spin text-blue-600 shrink-0" />
                <span className="text-[13px] font-semibold text-slate-900 truncate">
                  正在执行：{activeJob.instruction || '项目分析任务'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium whitespace-nowrap shrink-0">
                  运行中 · {activeJob.startedAt}
                </span>
                {onCancelJob && (
                  <button
                    type="button"
                    onClick={() => onCancelJob(activeJob.id)}
                    className="h-6 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 whitespace-nowrap shrink-0"
                  >
                    取消运行
                  </button>
                )}
              </div>
            </div>
            <div className="text-xs text-blue-800 pl-6 flex items-center gap-2">
              <span className="font-mono text-slate-600 shrink-0">{activeJob.repoName}</span>
              <span className="text-slate-300">·</span>
              <span>{activeJob.progress}</span>
            </div>
          </section>
        )}

        {!running && lastCompletedTask && onOpenTask && (
          <section className="rounded-xl border border-slate-200/80 bg-[#FBFBFC] px-4 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0 text-xs text-slate-600">
              <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
              <span className="text-slate-400 shrink-0">最近完成：</span>
              <span className="font-mono text-slate-500 shrink-0">{lastCompletedTask.no}</span>
              <span className="font-medium text-slate-800 truncate">{lastCompletedTask.title}</span>
            </div>
            <button
              type="button"
              onClick={() => onOpenTask(lastCompletedTask.id)}
              className="text-xs text-slate-600 hover:text-slate-900 font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              查看 Diff / 回滚 <ArrowRight size={12} />
            </button>
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
          {sortedSkills.length > 0 && (
            <div className="space-y-2 pb-3 border-b border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                  <Zap size={12} className="text-blue-600" /> 快速套用已沉淀技能（自动带入指令、校验命令与红线约束）
                </span>
                {appliedSkill && onOpenSkill && (
                  <button type="button" onClick={() => onOpenSkill(appliedSkill.id)} className="text-[11px] text-blue-600 hover:underline whitespace-nowrap">
                    编辑此技能规则
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sortedSkills.map((sk) => {
                  const active = sk.id === appliedSkill?.id
                  return (
                    <button
                      key={sk.id}
                      type="button"
                      onClick={() => (active ? clearSkillPreset() : applySkillPreset(sk))}
                      className={`px-2.5 h-7 rounded-lg border text-xs inline-flex items-center gap-1.5 transition whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-[#FBFBFC] border-slate-200 text-slate-700 hover:border-slate-400'
                      }`}
                    >
                      <span>{sk.name}</span>
                      {sk.agentId === agent.id && !active && (
                        <span className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1">推荐</span>
                      )}
                      {active && <X size={11} className="text-slate-300" />}
                    </button>
                  )
                })}
              </div>
              {appliedSkill && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] text-emerald-900 flex items-center justify-between gap-2">
                  <span className="min-w-0">
                    已套用 <b>「{appliedSkill.name}」</b> · 红线：{appliedSkill.constraints || '默认约束'}（最多 {appliedSkill.maxFiles} 文件{appliedSkill.keepAssertions ? ' · 严禁放宽断言' : ''}）
                  </span>
                  <button type="button" onClick={clearSkillPreset} className="text-emerald-700 hover:text-emerald-900 underline shrink-0 whitespace-nowrap">
                    取消套用
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-slate-800">
                1. 目标源码定位（已扫到 {files.length} 个文件）
              </span>
              <div className="flex items-center gap-2">
                {gitDiffLen > 0 && <span className="text-[11px] text-emerald-600 font-mono">git diff ({gitDiffLen} 字符)</span>}
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 gap-0.5">
                  <button
                    type="button"
                    onClick={() => setAutoLocate(true)}
                    className={`px-2.5 h-6 rounded-md text-[11px] transition ${autoLocate ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    AI 自动定位（推荐）
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoLocate(false)}
                    className={`px-2.5 h-6 rounded-md text-[11px] transition ${!autoLocate ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    手动指定文件
                  </button>
                </div>
              </div>
            </div>

            {autoLocate ? (
              <div className="rounded-lg border border-slate-200/80 bg-[#FBFBFC] px-3.5 py-2.5 text-xs text-slate-600 leading-relaxed">
                不知道问题在哪个文件也没关系：运行后工作台会自动结合<b className="text-slate-800">关键字检索 + 报错堆栈 + 定位模型</b>找出最相关的 1～5 个源码文件，再交给编码模型生成补丁。
              </div>
            ) : (
              <>
                <SelectMenu
                  value=""
                  searchable
                  searchPlaceholder="筛选文件..."
                  selectedValues={selectedFiles}
                  options={files.map((f) => ({ value: f, label: f, hint: selectedFiles.includes(f) ? '已选' : undefined }))}
                  placeholder={files.length > 0 ? `从项目 ${files.length} 个文件中下拉勾选（已选 ${selectedFiles.length}/8 个）` : '目录中未扫描到源码文件'}
                  emptyText="未找到匹配文件"
                  onChange={toggleFile}
                />
                {selectedFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {selectedFiles.map((f) => (
                      <Tooltip key={f} content="点击移除">
                        <button onClick={() => toggleFile(f)} className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-700 text-xs font-mono transition">
                          {f} ×
                        </button>
                      </Tooltip>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {(agent.id === 'ci' || Boolean(appliedSkill?.sandboxCmd?.trim())) && (
            <label className="block">
              <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5"><Terminal size={13} /> 2. 本地校验命令（先跑命令收集真实报错，再交由模型分析）</span>
              <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="例如: npx tsc --noEmit 或 npm test" className="mt-1.5 w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-900" />
            </label>
          )}

          <label className="block">
            <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5"><Sparkles size={13} /> {agent.id === 'ci' || Boolean(appliedSkill?.sandboxCmd?.trim()) ? '3.' : '2.'} {agent.id === 'feature' ? '新需求描述' : '任务目标 / 审查指令'}</span>
            <textarea
              rows={2}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder={preset.prompt}
              className="mt-1.5 w-full p-2.5 rounded-lg border border-slate-200 text-xs leading-relaxed outline-none focus:border-slate-900 resize-y placeholder:text-slate-400"
            />
          </label>

          {/* 高级编排模式切换 */}
          <div className="rounded-xl border border-slate-200/80 bg-[#FBFBFC] p-3 space-y-2">
            <div className="text-[11px] font-semibold text-slate-500">高级协作模式（按需开启）</div>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-800 flex items-center gap-1"><Swords size={12} className="text-blue-600" /> 双模型互搏</div>
                  <div className="text-[10px] text-slate-400 truncate">生成后交审查模型复核打回</div>
                </div>
                <Switch checked={debate} onChange={(v) => { setDebate(v); if (v) { setAbCompare(false); setBatchAudit(false) } }} label="双模型互搏" />
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-800 flex items-center gap-1"><Layers size={12} className="text-emerald-600" /> A/B 方案对比</div>
                  <div className="text-[10px] text-slate-400 truncate">双模型并行出方案择优</div>
                </div>
                <Switch checked={abCompare} onChange={(v) => { setAbCompare(v); if (v) { setDebate(false); setBatchAudit(false) } }} label="A/B 模型对比" />
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-800 flex items-center gap-1"><ShieldAlert size={12} className="text-amber-600" /> 全库体检队列</div>
                  <div className="text-[10px] text-slate-400 truncate">拆出多张独立待办卡片</div>
                </div>
                <Switch checked={batchAudit} onChange={(v) => { setBatchAudit(v); if (v) { setDebate(false); setAbCompare(false) } }} label="全库体检队列" />
              </div>
            </div>

            {abCompare && (
              <div className="grid grid-cols-2 gap-2.5 pt-1 fade-up">
                <SelectMenu
                  value={abProv?.id ?? ''}
                  options={providersWithModels.map((p) => ({ value: p.id, label: `对比供应商：${p.name}` }))}
                  onChange={(pid) => {
                    setAbProviderId(pid)
                    const p = providersWithModels.find((x) => x.id === pid)
                    setAbModel(p?.models[0] ?? '')
                  }}
                />
                <SelectMenu
                  value={abModel}
                  searchable
                  searchPlaceholder="筛选对比模型..."
                  options={(abProv?.models ?? []).map((m) => ({ value: m, label: m }))}
                  placeholder="选择模型 B..."
                  onChange={setAbModel}
                />
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span className="whitespace-pre-wrap break-all">{errorMsg}</span>
            </div>
          )}

          {running && progressMsg && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/60 px-3.5 py-2.5 text-xs text-blue-800 flex items-center gap-2">
              <Loader2 size={14} className="animate-spin shrink-0" />
              <span>{progressMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-1 gap-3">
            <span className="text-[11px] text-slate-400">
              {!instruction.trim() && !(agent.id === 'ci' && command.trim())
                ? '请先输入具体需求描述，或点击上方「已沉淀技能」一键套用'
                : '生成补丁后可先用 Worktree 影子沙箱预演，只有点击「应用补丁」才写入主目录'}
            </span>
            <button
              type="button"
              disabled={running || !modelReady || (!instruction.trim() && !(agent.id === 'ci' && command.trim()))}
              onClick={() =>
                onLaunch({
                  autoLocate,
                  targetFiles: autoLocate ? [] : selectedFiles,
                  command,
                  instruction: instruction.trim() || `运行 ${command.trim()} 捕获报错并自动定位修复`,
                  debate,
                  abCompare,
                  abProviderId: abProv?.id ?? '',
                  abModel,
                  batchAudit,
                  skillId: appliedSkill?.id,
                })
              }
              className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {running ? <Loader2 size={14} className="animate-spin shrink-0" /> : <Play size={13} className="shrink-0" />}
              <span>{running ? '正在执行…' : batchAudit ? '运行全库体检' : '立即运行并生成 Diff'}</span>
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-slate-100 bg-[#FBFBFC] px-4 py-3 text-[11px] text-slate-500 flex items-center gap-4 flex-wrap">
          <span className="flex items-center gap-1"><Check size={12} className="text-emerald-600" /> 真实读写本地源码</span>
          <span className="flex items-center gap-1"><Check size={12} className="text-emerald-600" /> 支持新建文件与回滚删除</span>
          <span className="flex items-center gap-1"><Check size={12} className="text-emerald-600" /> Worktree 影子沙箱零污染验证</span>
        </section>
      </div>
    </main>
  )
}
