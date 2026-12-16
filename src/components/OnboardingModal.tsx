import { useState } from 'react'
import { AlertCircle, ArrowRight, Check, FolderGit2, FolderOpen, GitBranch, Loader2, ShieldCheck, Terminal, X } from 'lucide-react'
import type { RepoItem, SecurityLevel } from '../types/agent'
import { inspectLocalRepo, pickLocalFolder, setupLocalGit, type RepoInspectResult } from '../utils/desktopApi'
import { CheckBox } from './ui/Controls'
import { useI18n } from '../i18n'

interface Props {
  open: boolean
  onClose: () => void
  onComplete: (repo: Omit<RepoItem, 'id'>, level: SecurityLevel) => void
  defaultLevel: SecurityLevel
}

export default function OnboardingModal({ open, onClose, onComplete, defaultLevel }: Props) {
  const { t } = useI18n()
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
        message: e instanceof Error ? e.message : t('onboard.inspectFailed'),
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
        setErr(t('onboard.errSelectPath'))
        return
      }
      if (!repoName.trim()) {
        setRepoName(deriveName(repoPath))
      }
      const res = inspectRes && inspectRes.isDir ? inspectRes : await runInspect(repoPath)
      if (!res || !res.isDir) {
        setErr(res?.message || t('onboard.errNotDir'))
        return
      }
    }
    if (step === 2 && !Object.values(selectedAgents).some(Boolean)) {
      setErr(t('onboard.errSelectAgent'))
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
        branch: hasGit ? branch.trim() || 'main' : t('onboard.noGitBranch'),
        status: !hasGit ? t('onboard.statusFolder') : hasCommits ? t('onboard.statusGit') : t('onboard.statusGitNoCommit'),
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
            <h2 className="text-[15px] font-bold text-slate-900">{t('onboard.title')}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{t('onboard.subtitle', { step })}</p>
          </div>
          <button onClick={onClose} aria-label={t('onboard.closeAria')} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400"><X size={16} /></button>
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
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800"><FolderGit2 size={14} className="text-blue-600" /> {t('onboard.step1Title')}</div>
                {repoPath.trim() && (
                  <button type="button" onClick={() => void runInspect(repoPath)} disabled={inspecting} className="h-7 px-2.5 rounded-md border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-50 flex items-center gap-1">
                    {inspecting && <Loader2 size={11} className="animate-spin" />} {t('onboard.reinspect')}
                  </button>
                )}
              </div>

              <div>
                <span className="text-[11px] text-slate-500">{t('onboard.localPath')}</span>
                <div className="mt-1 flex gap-2">
                  <input
                    value={repoPath}
                    onChange={(e) => {
                      const v = e.target.value
                      setRepoPath(v)
                      if (!repoName.trim()) setRepoName(deriveName(v))
                    }}
                    onBlur={() => { if (repoPath.trim()) void runInspect(repoPath) }}
                    placeholder={t('onboard.pathPlaceholder')}
                    className="flex-1 h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => void browseFolder()}
                    disabled={picking}
                    className="h-9 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60 transition"
                  >
                    {picking ? <Loader2 size={13} className="animate-spin" /> : <FolderOpen size={13} />}
                    {picking ? t('onboard.picking') : t('onboard.browse')}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] text-slate-500">{t('onboard.repoName')}</span>
                  <input value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder={t('onboard.repoNamePlaceholder')} className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-900" />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-500">{t('onboard.branchName')}</span>
                  <input value={branch} onChange={(e) => setBranch(e.target.value)} className="mt-1 w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-900" />
                </label>
              </div>

              {inspectRes && (
                <div className="space-y-3">
                  <div className={`text-xs flex items-center gap-1.5 ${!inspectRes.isDir ? 'text-rose-600' : inspectRes.hasGit && inspectRes.hasCommits ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {inspectRes.isDir && inspectRes.hasGit && inspectRes.hasCommits ? <Check size={13} /> : <AlertCircle size={13} />}
                    <span>
                      {inspectRes.message}
                      {inspectRes.hasGit ? t('onboard.inspectGitStats', { branch: inspectRes.branch, count: inspectRes.dirtyCount }) : ''}
                    </span>
                  </div>

                  {needsGitConfig && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                          <GitBranch size={13} />
                          {!inspectRes.hasGit ? t('onboard.noDotGit') : !inspectRes.hasCommits ? t('onboard.noInitCommit') : t('onboard.gitSigIncomplete')}
                        </span>
                        <span className="text-[11px] text-amber-700">{t('onboard.gitOptionalHint')}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <input value={gitName} onChange={(e) => setGitName(e.target.value)} placeholder={t('onboard.gitNamePlaceholder')} className="h-8 px-2.5 rounded-lg border border-amber-200 bg-white text-xs font-mono outline-none focus:border-slate-900" />
                        <input value={gitEmail} onChange={(e) => setGitEmail(e.target.value)} placeholder={t('onboard.gitEmailPlaceholder')} className="h-8 px-2.5 rounded-lg border border-amber-200 bg-white text-xs font-mono outline-none focus:border-slate-900" />
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer" onClick={() => setInitCommit((v) => !v)}>
                          <CheckBox checked={initCommit} onChange={setInitCommit} />
                          <span>{t('onboard.initCommitLabel')}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleSetupGit()}
                          disabled={settingUpGit}
                          className="h-7 px-3 rounded-md bg-[#4268E8] text-white text-[11px] font-medium hover:bg-[#3557D0] whitespace-nowrap shrink-0 disabled:opacity-60 transition"
                        >
                          {settingUpGit ? t('onboard.settingUp') : !inspectRes.hasGit ? t('onboard.gitInit') : t('onboard.gitComplete')}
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
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800"><Terminal size={14} className="text-blue-600" /> {t('onboard.step2Title')}</div>
              {[
                { id: 'ci', name: t('onboard.agentCiName'), desc: t('onboard.agentCiDesc') },
                { id: 'pr', name: t('onboard.agentPrName'), desc: t('onboard.agentPrDesc') },
                { id: 'deps', name: t('onboard.agentDepsName'), desc: t('onboard.agentDepsDesc') },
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
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800"><ShieldCheck size={14} className="text-blue-600" /> {t('onboard.step3Title')}</div>
              {!inspectRes?.hasGit && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {t('onboard.noGitNotice')}
                </div>
              )}
              {[
                { k: 'L1' as const, title: t('onboard.l1Title'), desc: t('onboard.l1Desc') },
                { k: 'L2' as const, title: t('onboard.l2Title'), desc: t('onboard.l2Desc') },
                { k: 'L3' as const, title: t('onboard.l3Title'), desc: t('onboard.l3Desc') },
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
            {step > 1 ? t('onboard.prev') : t('onboard.cancel')}
          </button>
          {err && <span className="text-xs text-rose-600 mr-auto">{err}</span>}
          {step < 3 ? (
            <button onClick={() => void nextStep()} className="h-8 px-4 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] flex items-center gap-1 transition">
              {t('onboard.next')} <ArrowRight size={13} />
            </button>
          ) : (
            <button onClick={finish} className="h-8 px-4 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] flex items-center gap-1 transition">
              <Check size={13} /> {inspectRes?.hasGit ? t('onboard.finishGit') : t('onboard.finishFolder')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
