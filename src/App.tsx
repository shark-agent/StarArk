import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  agents as initAgents,
  baseSkills,
  defaultSettings,
  initialNotifications,
  repos as initRepos,
} from './data/mockTasks'
import type {
  AuditKind,
  AuditLog,
  NotificationItem,
  Phase,
  PipelineStep,
  RepoItem,
  SecurityLevel,
  Skill,
  StepState,
  Task,
  ViewMode,
  WorkbenchSettings,
} from './types/agent'
import {
  applyFilePatches,
  callProviderChat,
  clearSharedState,
  gitCommitFiles,
  loadSharedState,
  openInIde,
  pollRepoWatch,
  providerKind,
  rollbackFilePatches,
  runRepoCommand,
  sandboxWorktreeVerify,
  saveSharedState,
} from './utils/desktopApi'
import { executeAgentRun, type LaunchOptions } from './utils/agentRunner'
import TopBar from './components/TopBar'
import LeftSidebar from './components/LeftSidebar'
import TaskHeader from './components/TaskHeader'
import AgentPipeline from './components/AgentPipeline'
import DiffViewer from './components/DiffViewer'
import ApprovalCard from './components/ApprovalCard'
import AuditPanel from './components/AuditPanel'
import HomeView from './components/HomeView'
import SkillView from './components/SkillView'
import SettingsView from './components/SettingsView'
import OnboardingModal from './components/OnboardingModal'
import NotificationsDrawer from './components/NotificationsDrawer'
import TaskLaunchpad from './components/TaskLaunchpad'
import AuditExportButton from './components/AuditExportButton'

export type SandboxState = 'idle' | 'running' | 'passed'
export interface Note { id: string; q: string; a: string }
export interface RunningJob {
  id: string
  agentId: string
  agentName: string
  repoName: string
  instruction: string
  progress: string
  startedAt: string
}

export interface Runtime {
  phase: Phase
  sandbox: SandboxState
  verified: boolean
  checks: Record<string, boolean>
  audit: AuditLog[]
  saved: boolean
  notes: Note[]
  error?: string
  committedHash?: string
}

const OPERATOR = '张晨（你）'
const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false })
let seq = 0
const uid = () => `u${Date.now()}-${seq++}`

function deriveSteps(base: PipelineStep[], rt: Runtime): { step: PipelineStep; state: StepState }[] {
  return base.map((step, i) => {
    let state: StepState
    if (i <= 1) state = i === 1 && rt.sandbox === 'running' ? 'running' : 'done'
    else if (i === 2) state = rt.phase === 'awaiting' && rt.sandbox === 'idle' ? 'running' : 'done'
    else if (i === 3) state = rt.phase === 'executed' ? 'done' : 'pending'
    else state = rt.phase === 'executed' ? (rt.verified ? 'done' : 'running') : 'todo'
    return { step, state }
  })
}

export default function App() {
  const [hydrated, setHydrated] = useState(false)
  const [view, setView] = useState<ViewMode>('home')
  const [selectedAgentId, setSelectedAgentId] = useState<string>('feature')
  const [taskList, setTaskList] = useState<Task[]>([])
  const [rt, setRt] = useState<Record<string, Runtime>>({})
  const [repos, setRepos] = useState<RepoItem[]>(initRepos)
  const [activeRepoId, setActiveRepoId] = useState<string>('')
  const [skillList, setSkillList] = useState<Skill[]>(baseSkills)
  const [activeSkillId, setActiveSkillId] = useState<string>(baseSkills[0]?.id ?? '')
  const [settings, setSettings] = useState<WorkbenchSettings>(defaultSettings)
  const [notifications, setNotifications] = useState<NotificationItem[]>(initialNotifications)
  const [savedAt, setSavedAt] = useState<string>('')

  const [paletteOpen, setPaletteOpen] = useState(false)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [notifyOpen, setNotifyOpen] = useState(false)
  const [syncTick, setSyncTick] = useState(0)
  const [watchActive, setWatchActive] = useState(false)

  const [runningJobs, setRunningJobs] = useState<RunningJob[]>([])
  const [launchError, setLaunchError] = useState('')
  const [forceLaunchpad, setForceLaunchpad] = useState(false)
  const [ideNotice, setIdeNotice] = useState<{ ok: boolean; msg: string } | null>(null)
  const timers = useRef<number[]>([])

  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  useEffect(() => {
    void loadSharedState()
      .then((disk) => {
        if (!disk) return
        if (disk.view) setView(disk.view)
        if (disk.taskId) setSelectedAgentId(disk.taskId)
        if (Array.isArray(disk.taskList)) setTaskList(disk.taskList)
        if (disk.rt) setRt(disk.rt)
        if (Array.isArray(disk.repos)) setRepos(disk.repos)
        if (typeof disk.activeRepoId === 'string') setActiveRepoId(disk.activeRepoId)
        if (disk.skillList?.length) setSkillList(disk.skillList)
        if (disk.activeSkillId) setActiveSkillId(disk.activeSkillId)
        if (disk.settings) {
          const ds = disk.settings
          setSettings((prev) => ({
            ...prev,
            ...ds,
            routes: { ...prev.routes, ...(ds.routes ?? {}) },
            providers: ds.providers?.length ? ds.providers : prev.providers,
          }))
        }
        if (Array.isArray(disk.notifications)) setNotifications(disk.notifications)
        if (disk.savedAt) setSavedAt(disk.savedAt)
      })
      .finally(() => setHydrated(true))
  }, [])

  const persistNow = useCallback(() => {
    const t = now()
    void saveSharedState({
      version: 1,
      view,
      taskId: selectedAgentId,
      activeRepoId,
      activeSkillId,
      taskList,
      rt,
      repos,
      skillList,
      settings,
      notifications,
      savedAt: t,
    }).then((ok) => {
      if (ok) setSavedAt(t)
    })
    return true
  }, [view, selectedAgentId, activeRepoId, activeSkillId, taskList, rt, repos, skillList, settings, notifications])

  useEffect(() => {
    if (!hydrated) return
    persistNow()
  }, [hydrated, persistNow])

  const activeAgent = initAgents.find((a) => a.id === selectedAgentId || a.taskId === selectedAgentId) ?? initAgents[0]
  const activeRepo = repos.find((r) => r.id === activeRepoId) ?? repos[0]

  // 仅当用户显式开启「保存即检」时监听本地文件改动，并自动运行校验命令
  useEffect(() => {
    if (!watchActive || !activeRepo?.path) {
      if (activeRepo?.path) void pollRepoWatch(activeRepo.path, false)
      return
    }
    const repoPath = activeRepo.path
    const repoName = activeRepo.name
    let busy = false
    const id = window.setInterval(async () => {
      if (busy) return
      const res = await pollRepoWatch(repoPath, true)
      if (res.changed.length > 0) {
        busy = true
        try {
          const chk = await runRepoCommand(repoPath, settings.defaultTestCmd)
          if (!chk.ok) {
            setNotifications((n) => [
              {
                id: uid(),
                time: now(),
                repo: repoName,
                title: `文件保存校验失败：${res.changed.slice(0, 2).join(', ')}`,
                desc: `${settings.defaultTestCmd} 返回退出码 ${chk.exitCode}，可切至「Bug 修复与 CI」一键修复。`,
                kind: 'alert',
                unread: true,
                taskId: 'ci',
              },
              ...n,
            ])
            if (settings.nativeNotify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              new Notification(`${repoName} 保存校验未通过`, { body: `${res.changed[0]} 改动触发报错` })
            }
          }
        } finally {
          busy = false
        }
      }
    }, 2500)
    return () => {
      window.clearInterval(id)
      void pollRepoWatch(repoPath, false)
    }
  }, [watchActive, activeRepo?.path, activeRepo?.name, settings.defaultTestCmd, settings.nativeNotify])

  const task = useMemo(
    () =>
      forceLaunchpad
        ? undefined
        : taskList.find((t) => t.id === selectedAgentId) ??
          taskList.find((t) => t.agentId === activeAgent.id && (!activeRepo || t.repoPath === activeRepo.path)),
    [forceLaunchpad, taskList, activeAgent.id, activeRepo, selectedAgentId],
  )
  const cur = task ? rt[task.id] : undefined

  const patch = useCallback((id: string, fn: (r: Runtime) => Runtime) => setRt((s) => ({ ...s, [id]: fn(s[id]) })), [])
  const log = (kind: AuditKind, title: string, desc: string, actor: string): AuditLog => ({ id: uid(), time: now(), kind, title, desc, actor })

  const launchAgentTask = async (input: Omit<LaunchOptions, 'agent' | 'repo' | 'settings' | 'onProgress'>) => {
    if (!activeRepo) return
    const jobId = uid()
    const agentSnap = activeAgent
    const repoSnap = activeRepo
    setLaunchError('')
    setRunningJobs((jobs) => [
      {
        id: jobId,
        agentId: agentSnap.id,
        agentName: agentSnap.name,
        repoName: repoSnap.name,
        instruction: input.instruction.slice(0, 60),
        progress: '正在启动代理分析…',
        startedAt: now(),
      },
      ...jobs,
    ])
    try {
      const result = await executeAgentRun({
        ...input,
        agent: agentSnap,
        repo: repoSnap,
        settings,
        onProgress: (msg) =>
          setRunningJobs((jobs) => jobs.map((j) => (j.id === jobId ? { ...j, progress: msg } : j))),
      })
      if (!result.ok) {
        setLaunchError(result.error)
        return
      }
      const created = result.tasks
      const newRts: Record<string, Runtime> = {}
      for (const t of created) {
        newRts[t.id] = {
          phase: 'awaiting',
          sandbox: 'idle',
          verified: false,
          checks: Object.fromEntries(t.approval.checklist.map((c) => [c.id, c.checked])),
          audit: t.audit,
          saved: false,
          notes: [],
        }
      }

      setTaskList((list) => {
        const cleaned = input.batchAudit
          ? list
          : list.filter((t) => rt[t.id]?.phase === 'executed' || !(t.agentId === agentSnap.id && t.repoPath === repoSnap.path))
        return [...created, ...cleaned]
      })
      setRt((prev) => ({ ...prev, ...newRts }))
      setForceLaunchpad(false)
      setSelectedAgentId(created[0].id)
      setNotifications((n) => [
        ...created.map((t) => ({
          id: uid(),
          time: '刚刚',
          repo: repoSnap.name,
          title: `${t.no} ${t.title}`,
          desc: t.approval.conclusion,
          kind: 'alert' as const,
          unread: true,
          taskId: t.id,
        })),
        ...n,
      ])
      if (created.length > 1) setView('home')
    } catch (e) {
      setLaunchError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunningJobs((jobs) => jobs.filter((j) => j.id !== jobId))
    }
  }

  const selectVariant = (idx: number) => {
    if (!task || !task.variants?.[idx] || cur?.phase === 'executed') return
    const v = task.variants[idx]
    setTaskList((list) =>
      list.map((t) =>
        t.id === task.id
          ? {
              ...t,
              activeVariantIdx: idx,
              files: v.files,
              fileEdits: v.fileEdits,
              approval: { ...t.approval, conclusion: v.summary, tscBadge: `${v.files.length} 个文件` },
            }
          : t,
      ),
    )
  }

  const runSandbox = async () => {
    if (!task || !cur) return
    if (cur.sandbox === 'running' || cur.phase === 'executed') return
    patch(task.id, (r) => ({ ...r, error: undefined, sandbox: 'running' }))
    const res = await sandboxWorktreeVerify(
      task.repoPath,
      settings.defaultTestCmd,
      task.fileEdits.map((e) => ({ file: e.file, content: e.patchedContent })),
    )
    if (!res.ok) {
      patch(task.id, (r) => ({
        ...r,
        sandbox: 'idle',
        error: `${res.message} (exitCode=${res.exitCode}): ${(res.stderr || res.stdout).slice(0, 260)}`,
        audit: [...r.audit, log('rollback', 'Worktree 沙箱预演未通过', `${settings.defaultTestCmd} 返回退出码 ${res.exitCode}`, '影子沙箱')],
      }))
      return
    }
    patch(task.id, (r) => ({
      ...r,
      sandbox: 'passed',
      audit: [...r.audit, log('sandbox', res.isolated ? 'Worktree 影子沙箱预演通过' : '本地校验通过', res.message, '影子沙箱')],
    }))
  }

  const approve = async () => {
    if (!task || !cur || cur.phase === 'executed') return
    const unchecked = task.approval.checklist.filter((c) => !cur.checks[c.id]).length
    if (unchecked > 0) {
      patch(task.id, (r) => ({ ...r, error: `无法应用补丁：请先确认全部前置检查项（还剩 ${unchecked} 项未勾选）` }))
      return
    }
    const hitRule = settings.protectedPaths.find((rule) => {
      const prefix = rule.replace(/\*.*$/, '')
      return prefix && task.files.some((f) => f.file.includes(prefix))
    })
    if (hitRule) {
      patch(task.id, (r) => ({
        ...r,
        error: `安全红线拦截：变更文件命中受保护规则「${hitRule}」，已禁止写入`,
        audit: [...r.audit, log('rollback', '安全红线拦截写入', `命中受保护路径规则「${hitRule}」`, '策略引擎')],
      }))
      return
    }

    const writeRes = await applyFilePatches(
      task.repoPath,
      task.id,
      task.fileEdits.map((e) => ({ file: e.file, content: e.patchedContent })),
    )
    if (!writeRes.ok) {
      patch(task.id, (r) => ({ ...r, error: `写入磁盘失败：${writeRes.message}` }))
      return
    }

    patch(task.id, (r) => ({
      ...r,
      error: undefined,
      phase: 'executed',
      verified: false,
      audit: [...r.audit, log('human', '已写入本地工作区', writeRes.message, OPERATOR)],
    }))

    const verifyRes = await runRepoCommand(task.repoPath, settings.defaultTestCmd)
    patch(task.id, (r) =>
      r.phase === 'executed'
        ? {
            ...r,
            verified: verifyRes.ok,
            error: verifyRes.ok ? undefined : `补丁已写入，但回归校验未通过 (exitCode=${verifyRes.exitCode})：${(verifyRes.stderr || verifyRes.stdout).slice(0, 260)}`,
            audit: [
              ...r.audit,
              log(
                verifyRes.ok ? 'verify' : 'rollback',
                verifyRes.ok ? '写入后校验通过' : '写入后校验未通过',
                `${settings.defaultTestCmd} · 耗时 ${verifyRes.durationMs}ms`,
                '本地校验器',
              ),
            ],
          }
        : r,
    )
  }

  const rollback = async () => {
    if (!task || !cur || cur.phase !== 'executed') return
    const rbRes = await rollbackFilePatches(task.id)
    if (!rbRes.ok) {
      patch(task.id, (r) => ({ ...r, error: `回滚失败：${rbRes.message}` }))
      return
    }
    patch(task.id, (r) => ({
      ...r,
      error: undefined,
      phase: 'awaiting',
      verified: false,
      sandbox: 'idle',
      committedHash: undefined,
      audit: [...r.audit, log('rollback', '已从备份回滚文件', `${rbRes.message} · ${new Date().toLocaleString('zh-CN', { hour12: false })}`, OPERATOR)],
    }))
  }

  const commitTask = async (msg: string) => {
    if (!task || !cur || cur.phase !== 'executed') return
    const res = await gitCommitFiles(
      task.repoPath,
      task.fileEdits.map((e) => e.file),
      msg,
    )
    if (!res.ok) {
      patch(task.id, (r) => ({ ...r, error: `Git 提交失败：${res.message}` }))
      return
    }
    patch(task.id, (r) => ({
      ...r,
      error: undefined,
      committedHash: res.hash,
      audit: [...r.audit, log('verify', '已提交至 Git', `${res.hash} · ${msg}`, OPERATOR)],
    }))
  }

  const toggleCheck = (cid: string) => {
    if (!task) return
    patch(task.id, (r) => ({ ...r, error: undefined, checks: { ...r.checks, [cid]: !r.checks[cid] } }))
  }

  const makeTaskSkill = (t: Task): Skill => ({
    id: `sk-${t.id}`,
    name: t.skillName,
    desc: '由真实任务沉淀 · 可复用 SOP',
    icon: 'zap',
    enabled: true,
    triggerRule: t.trigger,
    branches: t.branch,
    sandboxCmd: settings.defaultTestCmd,
    maxFiles: t.files.length + 2,
    keepAssertions: true,
    runCount: 1,
    lastRun: '刚刚沉淀',
    steps: t.steps.slice(0, 4).map((s) => s.label),
    yaml: `name: ${t.id}-sop\ntrigger: "${t.trigger}"\nsandbox_cmd: "${settings.defaultTestCmd}"`,
    runs: [{ id: `r-${t.id}`, taskNo: t.no, title: t.crumb, status: 'passed', duration: '刚刚', time: now() }],
  })

  const toggleSaveSkill = (on: boolean) => {
    if (!task) return
    const skId = `sk-${task.id}`
    patch(task.id, (r) => ({
      ...r,
      saved: on,
      audit: [...r.audit, log('auto', on ? '工作流已沉淀为技能' : '已取消沉淀技能', `「${task.skillName}」`, OPERATOR)],
    }))
    setSkillList((list) => {
      if (on) return list.some((s) => s.id === skId) ? list : [...list, makeTaskSkill(task)]
      return list.filter((s) => s.id !== skId)
    })
  }

  const handleAddSkill = () => {
    if (task && cur && !cur.saved) {
      const skId = `sk-${task.id}`
      toggleSaveSkill(true)
      setActiveSkillId(skId)
      setView('skill')
      return
    }
    const newId = `sk-custom-${Date.now()}`
    const created: Skill = {
      id: newId,
      name: `自定义编码技能 ${skillList.length + 1}`,
      desc: '自定义触发 · 本地工作区校验',
      icon: 'zap',
      enabled: true,
      triggerRule: '手动触发或变更提交',
      branches: 'main, feat/*',
      sandboxCmd: settings.defaultTestCmd,
      maxFiles: 5,
      keepAssertions: true,
      runCount: 0,
      lastRun: '尚未运行',
      steps: ['读取源码', '生成补丁', '本地校验', '人工确认'],
      yaml: `name: custom-skill\nsandbox_cmd: "${settings.defaultTestCmd}"\napproval_level: ${settings.securityLevel}`,
      runs: [],
    }
    setSkillList((list) => [...list, created])
    setActiveSkillId(newId)
    setView('skill')
  }

  const handleOpenIde = async (repoPath: string, file: string, line: number) => {
    const res = await openInIde(repoPath, file, line, settings.ide)
    setIdeNotice({ ok: res.ok, msg: res.message })
    window.setTimeout(() => setIdeNotice(null), 3500)
  }

  const ask = async (q: string) => {
    if (!task) return
    const route = settings.routes.review
    const prov = settings.providers.find((p) => p.id === route.providerId && p.enabled)
    const fallbackRoute = settings.routes.coding
    const fallbackProv = settings.providers.find((p) => p.id === fallbackRoute.providerId && p.enabled)
    const useProv = prov && route.model && (prov.isLocal || prov.apiKey) ? prov : fallbackProv
    const useModel = useProv === prov ? route.model : fallbackRoute.model

    if (!useProv || !useModel || (!useProv.isLocal && !useProv.apiKey.trim())) {
      patch(task.id, (r) => ({
        ...r,
        notes: [...r.notes, { id: uid(), q, a: '请先在「设置中心 → 模型与引擎」配置好模型供应商与 Key 后再向 Agent 追问。' }],
      }))
      return
    }

    const noteId = uid()
    patch(task.id, (r) => ({ ...r, notes: [...r.notes, { id: noteId, q, a: `正在向 ${useProv.name} / ${useModel} 追问…` }] }))
    const diffSummary = task.files.map((f) => `${f.file}:\n${f.lines.map((l) => `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '} ${l.text}`).join('\n')}`).join('\n\n')
    const res = await callProviderChat({
      kind: providerKind(useProv.id, useProv.baseUrl, useProv.kind),
      baseUrl: useProv.baseUrl,
      apiKey: useProv.apiKey,
      model: useModel,
      strength: route.strength,
      systemPrompt: '你是代码审查助手，用简洁中文直接回答开发者关于当前补丁的追问（不超过120字）。',
      userPrompt: `任务：${task.title}\n结论：${task.approval.conclusion}\nDiff：\n${diffSummary.slice(0, 4000)}\n\n开发者追问：${q}`,
    })
    patch(task.id, (r) => ({
      ...r,
      notes: r.notes.map((n) => (n.id === noteId ? { ...n, a: res.ok ? res.content.trim() : `请求失败：${res.message}` } : n)),
    }))
  }

  const activeSkill = skillList.find((s) => s.id === activeSkillId) ?? skillList[0]

  const updateSkill = (id: string, p: Partial<Skill>) => {
    setSkillList((list) =>
      list.map((s) => {
        if (s.id !== id) return s
        const next = { ...s, ...p }
        next.yaml = `name: ${next.id}\non:\n  branches: [${next.branches}]\nsandbox:\n  cmd: "${next.sandboxCmd}"\nguardrails:\n  max_files: ${next.maxFiles}\n  forbid_relaxed_assertions: ${next.keepAssertions}`
        return next
      }),
    )
  }

  const deleteSkill = (id: string) => {
    setSkillList((list) => {
      const rest = list.filter((s) => s.id !== id)
      if (activeSkillId === id && rest[0]) setActiveSkillId(rest[0].id)
      return rest
    })
    if (id.startsWith('sk-')) {
      const tid = id.replace(/^sk-/, '')
      if (rt[tid]) patch(tid, (r) => ({ ...r, saved: false }))
    }
    setView('home')
  }

  const testRunSkill = async (id: string) => {
    const sk = skillList.find((s) => s.id === id)
    if (!sk || !activeRepo) return
    const res = await runRepoCommand(activeRepo.path, sk.sandboxCmd)
    setSkillList((list) =>
      list.map((s) =>
        s.id === id
          ? {
              ...s,
              runCount: s.runCount + 1,
              lastRun: `${res.ok ? '通过' : '失败'} (${res.durationMs}ms)`,
              runs: [
                {
                  id: uid(),
                  taskNo: activeRepo.name,
                  title: res.ok ? `${sk.sandboxCmd} 执行通过` : `${sk.sandboxCmd} 返回退出码 ${res.exitCode}`,
                  status: res.ok ? 'passed' : 'failed',
                  duration: `${res.durationMs}ms`,
                  time: now(),
                },
                ...s.runs,
              ],
            }
          : s,
      ),
    )
  }

  const completeOnboarding = (repo: Omit<RepoItem, 'id'>, level: SecurityLevel) => {
    const newId = uid()
    const item: RepoItem = { id: newId, ...repo }
    setRepos((r) => [...r, item])
    setActiveRepoId(newId)
    setSettings((s) => ({
      ...s,
      securityLevel: level,
      sandboxMode: repo.hasGit && repo.hasCommits ? s.sandboxMode : '本地隔离目录',
    }))
    setNotifications((n) => [
      {
        id: uid(),
        time: '刚刚',
        repo: repo.name,
        title: `已接入本地项目 ${repo.name}`,
        desc: repo.hasGit
          ? `分支 ${repo.branch} 已就绪，可运行常驻代理进行开发、修复与审查。`
          : `已以无 Git 普通目录模式接入，可读取文件并由模型生成补丁。`,
        kind: 'success',
        unread: true,
      },
      ...n,
    ])
  }

  const removeRepo = (id: string) => {
    setRepos((r) => {
      const next = r.filter((x) => x.id !== id)
      if (activeRepoId === id) setActiveRepoId(next[0]?.id ?? '')
      return next
    })
  }

  const resetAll = () => {
    void clearSharedState()
    setTaskList([])
    setRt({})
    setRepos(initRepos)
    setActiveRepoId('')
    setSkillList(baseSkills)
    setActiveSkillId(baseSkills[0]?.id ?? '')
    setSettings(defaultSettings)
    setNotifications(initialNotifications)
    setSelectedAgentId('feature')
    setWatchActive(false)
    setView('home')
    setSavedAt(now())
  }

  const globalAudit = useMemo(
    () => taskList.flatMap((t) => (rt[t.id]?.audit ?? []).map((logItem) => ({ taskNo: t.no, log: logItem }))).reverse(),
    [taskList, rt],
  )

  const steps = task && cur ? deriveSteps(task.steps, cur) : []
  const status = task && cur
    ? (cur.phase === 'executed' ? (cur.verified ? 'done' : 'running') : cur.sandbox === 'running' ? 'running' : 'pending')
    : 'done'
  const removeTask = (id: string) => {
    setTaskList((list) => list.filter((t) => t.id !== id))
    setRt((prev) => {
      const copy = { ...prev }
      delete copy[id]
      return copy
    })
  }

  const pendingCount = taskList.filter((t) => rt[t.id]?.phase === 'awaiting' && rt[t.id]?.sandbox !== 'running').length
  const runningCount = runningJobs.length + taskList.filter((t) => rt[t.id]?.sandbox === 'running' || (rt[t.id]?.phase === 'executed' && !rt[t.id]?.verified)).length
  const activeAgentJob = runningJobs.find((j) => j.agentId === activeAgent.id)
  const unreadCount = notifications.filter((n) => n.unread).length
  const taskRepo = task ? repos.find((r) => r.path === task.repoPath) ?? activeRepo : activeRepo

  return (
    <div className="h-full flex flex-col bg-white text-slate-800">
      <TopBar
        view={view}
        task={task}
        activeAgent={activeAgent}
        activeSkill={activeSkill}
        status={status}
        agents={initAgents}
        repos={repos}
        activeRepoId={activeRepoId}
        onPickRepo={(rid) => { setActiveRepoId(rid); setForceLaunchpad(false) }}
        onOpenOnboarding={() => setOnboardingOpen(true)}
        open={paletteOpen}
        setOpen={setPaletteOpen}
        onPickAgent={(aid) => { setSelectedAgentId(aid); setForceLaunchpad(false); setView('task') }}
        onNavigate={setView}
        onRunTests={() => void runSandbox()}
        onApprove={() => void approve()}
        unreadCount={unreadCount}
        onOpenNotify={() => setNotifyOpen(true)}
        ideName={settings.ide}
        watchActive={watchActive}
        onToggleWatch={() => {
          if (!watchActive && typeof Notification !== 'undefined' && Notification.permission === 'default') {
            void Notification.requestPermission()
          }
          setWatchActive((v) => !v)
        }}
        onOpenIde={(file, line) => {
          if (task) void handleOpenIde(task.repoPath, file, line)
        }}
      />

      <div className="shrink-0 flex justify-end border-b border-slate-100 px-4 py-1.5">
        <AuditExportButton entries={globalAudit} />
      </div>

      {ideNotice && (
        <div className={`fixed top-14 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-lg shadow-lg text-xs border fade-up ${ideNotice.ok ? 'bg-slate-900 text-white border-slate-800' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
          {ideNotice.msg}
        </div>
      )}

      <div className="flex-1 flex min-h-0">
        <LeftSidebar
          view={view}
          onNavigate={setView}
          agents={initAgents.map((a) => ({
            ...a,
            desc: activeRepo ? `${activeRepo.name} · 点击运行` : a.desc,
            lastActive: syncTick > 0 ? '刚刚同步' : activeRepo ? '就绪' : a.lastActive,
            status: activeRepo ? 'running' : 'idle',
          }))}
          activeTaskId={activeAgent.taskId}
          runningCount={runningCount}
          pendingCount={pendingCount}
          onSelectAgent={(aid) => { setSelectedAgentId(aid); setForceLaunchpad(false); setLaunchError(''); setView('task') }}
          onRefreshAgents={() => setSyncTick((x) => x + 1)}
          skills={skillList}
          activeSkillId={activeSkill?.id ?? ''}
          onSelectSkill={(sid) => { setActiveSkillId(sid); setView('skill') }}
          onAddSkill={handleAddSkill}
        />

        {view === 'home' && (
          <HomeView
            tasks={taskList}
            runningJobs={runningJobs}
            runtime={rt}
            agents={initAgents}
            repos={repos}
            skillsCount={skillList.length}
            onOpenTask={(tid) => { setSelectedAgentId(tid); setForceLaunchpad(false); setView('task') }}
            onRemoveTask={removeTask}
            onOpenOnboarding={() => setOnboardingOpen(true)}
            onOpenSettings={() => setView('settings')}
          />
        )}

        {view === 'task' && (
          task && cur ? (
            <>
              <main className="flex-1 min-w-0 overflow-y-auto bg-white">
                <div key={task.id} className="max-w-[760px] mx-auto px-7 py-6 space-y-5 fade-up">
                  <TaskHeader task={task} status={status} onNewScan={() => { setForceLaunchpad(true); setLaunchError('') }} />
                  <AgentPipeline steps={steps} />
                  <DiffViewer
                    files={task.files}
                    fontSize={settings.fontSize}
                    variants={task.variants}
                    activeVariantIdx={task.activeVariantIdx ?? 0}
                    onSelectVariant={selectVariant}
                    onOpenIde={(file, line) => void handleOpenIde(task.repoPath, file, line)}
                    ideName={settings.ide}
                  />
                  <ApprovalCard
                    data={task.approval}
                    checks={cur.checks}
                    onToggle={toggleCheck}
                    phase={cur.phase}
                    verified={cur.verified}
                    sandbox={cur.sandbox}
                    error={cur.error}
                    hasGit={Boolean(taskRepo?.hasGit)}
                    defaultCommitMsg={`${task.agentId === 'feature' ? 'feat' : task.agentId === 'ci' ? 'fix' : 'chore'}: ${task.title}`}
                    committedHash={cur.committedHash}
                    onSandbox={() => void runSandbox()}
                    onApprove={() => void approve()}
                    onRollback={() => void rollback()}
                    onCommit={commitTask}
                  />
                </div>
              </main>
              <AuditPanel
                phase={cur.phase}
                verified={cur.verified}
                skillName={task.skillName}
                audit={cur.audit}
                saved={cur.saved}
                onToggleSave={toggleSaveSkill}
                notes={cur.notes}
                onAsk={(q) => void ask(q)}
                taskKey={task.id}
                securityLevel={settings.securityLevel}
              />
            </>
          ) : (
            <TaskLaunchpad
              agent={activeAgent}
              repo={activeRepo}
              settings={settings}
              running={Boolean(activeAgentJob)}
              progressMsg={activeAgentJob?.progress ?? ''}
              errorMsg={launchError}
              onOpenOnboarding={() => setOnboardingOpen(true)}
              onOpenSettings={() => setView('settings')}
              onLaunch={(p) => void launchAgentTask(p)}
            />
          )
        )}

        {view === 'skill' && activeSkill && (
          <SkillView
            skill={activeSkill}
            securityLevel={settings.securityLevel}
            savedAt={savedAt}
            onUpdate={updateSkill}
            onDelete={deleteSkill}
            onTestRun={(id) => void testRunSkill(id)}
          />
        )}

        {view === 'settings' && (
          <SettingsView
            settings={settings}
            savedAt={savedAt}
            onSaveNow={persistNow}
            onResetAll={resetAll}
            onChange={(p) => setSettings((s) => ({ ...s, ...(typeof p === 'function' ? p(s) : p) }))}
            repos={repos}
            onRemoveRepo={removeRepo}
            onOpenOnboarding={() => setOnboardingOpen(true)}
          />
        )}
      </div>

      <OnboardingModal
        open={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onComplete={completeOnboarding}
        defaultLevel={settings.securityLevel}
      />

      <NotificationsDrawer
        open={notifyOpen}
        onClose={() => setNotifyOpen(false)}
        notifications={notifications}
        onMarkAllRead={() => setNotifications((n) => n.map((x) => ({ ...x, unread: false })))}
        onJumpTask={(tid) => { setSelectedAgentId(tid); setForceLaunchpad(false); setView('task') }}
        globalAudit={globalAudit}
      />
    </div>
  )
}
