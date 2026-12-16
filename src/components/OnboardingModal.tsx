import { useState } from 'react'
import { AlertCircle, ArrowRight, Check, FolderGit2, FolderOpen, GitBranch, Loader2, ShieldCheck, Terminal, X } from 'lucide-react'
import type { RepoItem, SecurityLevel } from '../types/agent'
import { inspectLocalRepo, pickLocalFolder, setupLocalGit, type RepoInspectResult } from '../utils/desktopApi'
import { CheckBox } from './ui/Controls'

interface Props {
  open: boolean
  onClose: () => void
  onComplete: (repo: Omit<RepoItem, 'id'>, level: SecurityLevel) => void
  defaultLevel: SecurityLevel
}

export default function OnboardingModal({ open, onClose, onComplete, defaultLevel }: Props) {
  const [step, setStep] = useState(1)
  const [repoName, setRepoName] = useState('')
  const [repoPath, setRepoPath] = useState('')
  const [branch, setBranch] = useState('main')
  const [picking, setPicking] = useState(false)
  const [inspecting, setInspecting] = useState(false)
  const [inspectRes, setInspectRes] = useState<RepoInspectResult | null>(null)

  const [gitName, setGitName] = useState('')
  const [gitEmail, setGitEmail] = useState('')
  const [initCommit, setInitCommit] = useState(true)
  const [settingUpGit, setSettingUpGit] = useState(false)

  const [selectedAgents, setSelectedAgents] = useState<Record<string, boolean>>({ ci: true, pr: true, deps: true })
  const [level, setLevel] = useState<SecurityLevel>(defaultLevel)
  const [err, setErr] = useState('')

  if (!open) return null

  const deriveName = (p: string) => {
    const clean = p.trim().replace(/[\\/]+$/, '')
    const parts = clean.split(/[\\/]/)
    return parts[parts.length - 1] || ''
  }

  const runInspect = async (targetPath: string): Promise<RepoInspectResult | null> => {
    const trimmed = targetPath.trim()
    if (!trimmed) {
      setInspectRes(null)
      return null
    }
    setInspecting(true)
    setErr('')
    try {
      const res = await inspectLocalRepo(trimmed)
      setInspectRes(res)
      if (res.hasGit && res.branch) setBranch(res.branch)
      if (res.gitUserName) setGitName(res.gitUserName)
      if (res.gitUserEmail) setGitEmail(res.gitUserEmail)
      return res
    } catch (e) {
      const failed: RepoInspectResult = {
        ok: false,
        isDir: false,
        hasGit: false,
        hasCommits: false,
        branch: '',
        dirtyCount: 0,
        gitUserName: '',
        gitUserEmail: '',
        remoteUrl: '',
        tools: [],
        message: e instanceof Error ? e.message : '目录检测失败',
      }
      setInspectRes(failed)
      return failed
    } finally {
      setInspecting(false)
    }
  }

  const browseFolder = async () => {
    setPicking(true)
    setErr('')
    try {
      const picked = await pickLocalFolder()
      if (picked) {
        setRepoPath(picked)
        if (!repoName.trim()) setRepoName(deriveName(picked))
        await runInspect(picked)
      }
    } finally {
      setPicking(false)
    }
  }

  const handleSetupGit = async () => {
    if (!repoPath.trim()) return
    setSettingUpGit(true)
    setErr('')
    try {
      const res = await setupLocalGit(repoPath, branch || 'main', gitName, gitEmail, initCommit)
      if (!res.ok) {
        setErr(res.message)
      } else {
        await runInspect(repoPath)
      }
    } finally {
      setSettingUpGit(false)
    }
  }

  const nextStep = async () => {
    if (step === 1) {
      if (!repoPath.trim()) {
        setErr('请先点击「选择文件夹…」或输入本地项目路径')
        return
      }
      if (!repoName.trim()) {
        setRepoName(deriveName(repoPath))
      }
      const res = inspectRes && inspectRes.isDir ? inspectRes : await runInspect(repoPath)
      if (!res || !res.isDir) {
        setErr(res?.message || '目录不存在，请重新选择')
        return
      }
    }
    if (step === 2 && !Object.values(selectedAgents).some(Boolean)) {
      setErr('请至少选择一个常驻编码代理')
      return
    }
    setErr('')
    setStep(step + 1)
  }

  const finish = () => {
    const hasGit = Boolean(inspectRes?.hasGit)
    const hasCommits = Boolean(inspectRes?.hasCommits)
    const mode: 'git' | 'folder' = hasGit ? 'git' : 'folder'
    const finalName = repoName.trim() || deriveName(repoPath) || 'local-project'
    onComplete(
      {
        name: finalName,
        path: repoPath.trim(),
        branch: hasGit ? branch.trim() || 'main' : '无 Git',
        status: !hasGit ? '普通目录监听中' : hasCommits ? 'Git 监听中' : 'Git (无提交)',
        hasGit,
        hasCommits,
        mode,
      },
      level,
    )
    setStep(1)
    setRepoName('')
    setRepoPath('')
    setInspectRes(null)
    setErr('')
    onClose()
  }

  const needsGitConfig = Boolean(inspectRes?.isDir && (!inspectRes.hasGit || !inspectRes.hasCommits || !inspectRes.gitUserName || !inspectRes.gitUserEmail))

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/25 flex items-center justify-center p-3 sm:p-4" onMouseDown={onClose}>
      <div className="w-[min(94vw,650px)] max-h-[92vh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col fade-up" onMouseDown={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">接入本地项目 · 初始化工作台</h2>
            <p className="text-xs text-slate-500 mt-0.5">步骤 {step} / 3 · 支持选择任意本地文件夹（含未初始化 Git 目录）</p>
          </div>
          <button onClick={onClose} aria-label="关闭引导" className="p-1 rounded-lg hover:bg-slate-100 text-slate-400"><X size={16} /></button>
        </div>

        <div className="px-6 pt-4 flex gap-2">
          {[1, 2, 3].map((n) => (
            <div key={n} className={`h-1 flex-1 rounded-full ${n <= step ? 'bg-blue-600' : 'bg-slate-200'}`} />
          ))}
        </div>

        <div className="px-6 py-5 max-h-[68vh] overflow-y-auto">
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800"><FolderGit2 size={14} className="text-blue-600" /> 选择本地项目目录</div>
                {repoPath.trim() && (
                  <button type="button" onClick={() => void runInspect(repoPath)} disabled={inspecting} className="h-7 px-2.5 rounded-md border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-50 flex items-center gap-1">
                    {inspecting && <Loader2 size={11} className="animate-spin" />} 重新检测
                  </button>
                )}
              </div>

              <div>
                <span className="text-[11px] text-slate-500">本地项目路径</span>
                <div className="mt-1 flex gap-2">
                  <input
                    value={repoPath}
                    onChange={(e) => {
                      const v = e.target.value
                      setRepoPath(v)
                      if (!repoName.trim()) setRepoName(deriveName(v))
                    }}
                    onBlur={() => { if (repoPath.trim()) void runInspect(repoPath) }}
                    placeholder="点击右侧「选择文件夹…」或输入本地目录路径"
                    className="flex-1 h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => void browseFolder()}
                    disabled={picking}
                    className="h-9 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60 transition"
                  >
                    {picking ? <Loader2 size={13} className="animate-spin" /> : <FolderOpen size={13} />}
                    {picking ? '等待选择…' : '选择文件夹…'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] text-slate-500">项目名称</span>
                  <input value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder="自动取文件夹名称" className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-900" />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-500">分支名称（Git 模式有效）</span>
                  <input value={branch} onChange={(e) => setBranch(e.target.value)} className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-900" />
                </label>
              </div>

              {inspectRes && (
                <div className="space-y-3">
                  <div className={`text-xs flex items-center gap-1.5 ${!inspectRes.isDir ? 'text-rose-600' : inspectRes.hasGit && inspectRes.hasCommits ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {inspectRes.isDir && inspectRes.hasGit && inspectRes.hasCommits ? <Check size={13} /> : <AlertCircle size={13} />}
                    <span>
                      {inspectRes.message}
                      {inspectRes.hasGit ? ` · 分支 ${inspectRes.branch} · 未提交改动 ${inspectRes.dirtyCount} 项` : ''}
                    </span>
                  </div>

                  {needsGitConfig && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                          <GitBranch size={13} />
                          {!inspectRes.hasGit ? '未检测到 .git 目录' : !inspectRes.hasCommits ? '尚无初始提交或 Git 签名' : 'Git 本地签名未完整配置'}
                        </span>
                        <span className="text-[11px] text-amber-700">可选：一键补全，或直接点「下一步」以普通目录模式接入</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <input value={gitName} onChange={(e) => setGitName(e.target.value)} placeholder="git user.name（如 Zhang Chen）" className="h-8 px-2.5 rounded-lg border border-amber-200 bg-white text-xs font-mono outline-none focus:border-slate-900" />
                        <input value={gitEmail} onChange={(e) => setGitEmail(e.target.value)} placeholder="git user.email（如 dev@example.com）" className="h-8 px-2.5 rounded-lg border border-amber-200 bg-white text-xs font-mono outline-none focus:border-slate-900" />
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer" onClick={() => setInitCommit((v) => !v)}>
                          <CheckBox checked={initCommit} onChange={setInitCommit} />
                          <span>同时创建空初始提交（不修改文件，用于启用 worktree 隔离）</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleSetupGit()}
                          disabled={settingUpGit}
                          className="h-7 px-3 rounded-md bg-[#4268E8] text-white text-[11px] font-medium hover:bg-[#3557D0] whitespace-nowrap shrink-0 disabled:opacity-60 transition"
                        >
                          {settingUpGit ? '执行中…' : !inspectRes.hasGit ? '一键 git init' : '补全 Git 配置'}
                        </button>
                      </div>
                    </div>
                  )}

                  {inspectRes.tools.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {inspectRes.tools.map((c) => (
                        <span key={c} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-700 font-mono">
                          <Check size={11} /> {c}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800"><Terminal size={14} className="text-blue-600" /> 选择要启用的常驻编码代理</div>
              {[
                { id: 'ci', name: 'CI 修复守护', desc: '监听单测与编译失败，自动复现并生成最小修复补丁' },
                { id: 'pr', name: 'PR 审查助手', desc: '变更提交后扫描并发竞态、内存泄漏与边界空值' },
                { id: 'deps', name: '依赖与重构', desc: '跟踪 CVE 安全漏洞与废弃 API，生成多文件安全迁移方案' },
              ].map((a) => (
                <button key={a.id} onClick={() => setSelectedAgents((s) => ({ ...s, [a.id]: !s[a.id] }))} className={`w-full text-left p-3.5 rounded-xl border flex items-start gap-3 transition ${selectedAgents[a.id] ? 'border-[#4268E8] bg-[#EEF2FF]/60' : 'border-slate-200 bg-white'}`}>
                  <span className={`mt-0.5 w-4 h-4 rounded grid place-items-center border ${selectedAgents[a.id] ? 'bg-[#4268E8] border-[#4268E8] text-white' : 'border-slate-300 bg-white'}`}>
                    {selectedAgents[a.id] && <Check size={11} strokeWidth={3} />}
                  </span>
                  <div>
                    <div className="text-[13px] font-semibold text-slate-900">{a.name}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{a.desc}</div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800"><ShieldCheck size={14} className="text-blue-600" /> 设定默认安全护栏等级</div>
              {!inspectRes?.hasGit && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  当前将以「无 Git 普通目录模式」接入：自动降级为本地隔离目录沙箱，并基于文件快照支持变更对比与回退。
                </div>
              )}
              {[
                { k: 'L1' as const, title: 'L1 保守模式（只读建议）', desc: '仅分析报错和生成 Diff，所有写入动作均需手动复制或确认。' },
                { k: 'L2' as const, title: 'L2 标准模式（受控自动 · 推荐）', desc: '允许在隔离环境自动跑测，写入工作区前进入待确认列表。' },
                { k: 'L3' as const, title: 'L3 高效模式（分支自动提交）', desc: '单测全部通过时自动 commit 到代理分支，仅 Push / 合并主干需人工确认。' },
              ].map((opt) => (
                <button key={opt.k} onClick={() => setLevel(opt.k)} className={`w-full text-left p-3.5 rounded-xl border transition ${level === opt.k ? 'border-[#4268E8] bg-[#EEF2FF]/60' : 'border-slate-200 hover:border-slate-300'}`}>
                  <div className="text-[13px] font-semibold text-slate-900">{opt.title}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
          <button onClick={() => { setErr(''); step > 1 ? setStep(step - 1) : onClose() }} className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-100">
            {step > 1 ? '上一步' : '取消'}
          </button>
          {err && <span className="text-xs text-rose-600 mr-auto">{err}</span>}
          {step < 3 ? (
            <button onClick={() => void nextStep()} className="h-8 px-4 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] flex items-center gap-1 transition">
              下一步 <ArrowRight size={13} />
            </button>
          ) : (
            <button onClick={finish} className="h-8 px-4 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] flex items-center gap-1 transition">
              <Check size={13} /> {inspectRes?.hasGit ? '完成并启动监听' : '以普通目录接入'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
