import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowUp,
  AtSign,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Cpu,
  FileCheck2,
  FileCode2,
  FileDiff,
  FolderGit2,
  FolderPlus,
  Gauge,
  GitBranch,
  Loader2,
  PanelRightOpen,
  RotateCcw,
  Share2,
  Shield,
  Slash,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react'
import type { AgentThread, DiffFile, EvidenceRecord, ProviderErrorCode, RepoItem, Skill, ToolTraceItem, WorkbenchSettings, WriteMode } from '../types/agent'
import { enhancePromptWithTerminology, type TerminologyEnhancement } from '../utils/agentLoop'
import { computeThreadContextStats, formatTokenCount } from '../utils/contextManager'
import { scanProjectFiles } from '../utils/desktopApi'
import WorkerProgressCard from './WorkerProgressCard'

function countDiffStats(f: DiffFile) {
  let add = 0
  let del = 0
  for (const l of f.lines) {
    if (l.type === 'add') add++
    else if (l.type === 'del') del++
  }
  return { add, del }
}

interface Props {
  thread: AgentThread
  repo?: RepoItem
  repos?: RepoItem[]
  settings: WorkbenchSettings
  skills: Skill[]
  prefillSkillId?: string
  running: boolean
  liveTraces: ToolTraceItem[]
  inspectorOpen: boolean
  concurrentConflicts?: { file: string; threadTitle: string }[]
  onToggleInspector: () => void
  onOpenReview?: () => void
  onAssignRepo?: (repoId: string) => void
  onToggleWorktreeIsolated?: () => void
  onCompactContext?: () => void
  onHandoverNewThread?: () => void
  onChangeWriteMode: (mode: WriteMode) => void
  onToggleAlignFirst?: () => void
  onSend: (params: { text: string; mentionedFiles: string[]; skill?: Skill }) => void
  onCancel: () => void
  onResolveCommand?: (approved: boolean) => void
  onResolveAlignment?: (reply: string, startCoding: boolean) => void
  onResumeCheckpoint?: () => void
  onDiscardCheckpoint?: () => void
  onShareThread?: () => void
  onArchiveThread?: () => void
  onDeleteThread?: () => void
  onRetryLast?: () => void
  quoteSeed?: { id: number; text: string }
  handoverSeed?: { id: number; threadId: string; text: string }
  onClearPrefillSkill?: () => void
  onOpenSettings: () => void
  onOpenOnboarding: () => void
}

const errorCodeMeta: Record<ProviderErrorCode, string> = {
  rate_limit: '限流 (429)',
  quota_exceeded: '额度/余额不足',
  auth_failed: '鉴权失败 (401/403)',
  model_not_found: '模型不可用 (404)',
  context_overflow: '上下文超限',
  server_overloaded: '服务端繁忙',
  timeout: '请求超时',
  network: '网络连接失败',
  bad_request: '请求参数错误 (400)',
  unknown: '请求异常',
}

const starters = [
  { label: '定位并修复报错', prompt: '请先运行类型/构建检查或扫描关键代码，帮我找出当前项目的报错并修复。' },
  { label: '梳理项目结构', prompt: '扫描当前仓库文件结构，告诉我核心模块入口和主要数据流是怎么设计的。' },
  { label: '开发一个新功能', prompt: '我想新增一个功能：' },
  { label: 'Code Review 改动', prompt: '请检查当前 git diff 或核心组件中是否存在空值边界、并发或性能隐患。' },
]

function renderInline(line: string) {
  const parts = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
  return parts.map((p, i) => {
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
      return (
        <code key={i} className="px-1.5 py-0.5 mx-0.5 rounded bg-slate-100 border border-slate-200/70 font-mono text-[12px] text-slate-800">
          {p.slice(1, -1)}
        </code>
      )
    }
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
      return (
        <strong key={i} className="font-semibold text-slate-900">
          {p.slice(2, -2)}
        </strong>
      )
    }
    return <span key={i}>{p}</span>
  })
}

function renderFormattedText(text: string) {
  const segments = text.split(/(```[\s\S]*?(?:```|$))/g)
  return segments.map((seg, si) => {
    if (seg.startsWith('```')) {
      const inner = seg.replace(/^```[^\n]*\n?/, '').replace(/`{1,3}$/, '').trimEnd()
      return (
        <pre key={si} className="my-1.5 rounded-lg bg-slate-900 text-slate-100 p-3 text-[12px] font-mono overflow-x-auto leading-relaxed">
          {inner}
        </pre>
      )
    }
    return seg.split('\n').map((line, idx) => (
      <div key={`${si}-${idx}`} className={line.trim() === '' ? 'h-2' : 'leading-relaxed'}>
        {renderInline(line)}
      </div>
    ))
  })
}

function TraceBlock({ traces, live }: { traces: ToolTraceItem[]; live?: boolean }) {
  const [open, setOpen] = useState(Boolean(live))
  useEffect(() => {
    if (live) setOpen(true)
  }, [live])
  if (traces.length === 0) return null

  return (
    <div className="rounded-xl border border-slate-200/90 bg-[#FBFBFC] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2 flex items-center gap-2 text-xs text-slate-600 hover:bg-slate-100/60 transition text-left"
      >
        {live ? (
          <Loader2 size={13} className="animate-spin text-blue-600 shrink-0" />
        ) : open ? (
          <ChevronDown size={13} className="text-slate-400 shrink-0" />
        ) : (
          <ChevronRight size={13} className="text-slate-400 shrink-0" />
        )}
        <span className="font-medium text-slate-800">
          {live ? `正在自主执行 (${traces.length} 步)…` : `已完成 ${traces.length} 步工具调用`}
        </span>
        <span className="text-[11px] text-slate-400 truncate">
          {traces[traces.length - 1]?.label}
        </span>
      </button>

      {open && (
        <div className="px-3.5 pb-2.5 pt-1 border-t border-slate-100 space-y-1.5">
          {traces.map((tr) => tr.worker ? <WorkerProgressCard key={tr.id} trace={tr} /> : (
            <div key={tr.id} className="flex items-start gap-2 text-[11.5px]">
              {tr.status === 'running' ? (
                <Loader2 size={12} className="animate-spin text-blue-600 shrink-0 mt-0.5" />
              ) : tr.status === 'error' ? (
                <AlertCircle size={12} className="text-rose-500 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 size={12} className="text-emerald-600 shrink-0 mt-0.5" />
              )}
              <span className="font-medium text-slate-700 shrink-0">{tr.label}</span>
              <span className="font-mono text-slate-500 truncate min-w-0 flex-1">{tr.detail}</span>
              {tr.durationMs !== undefined && (
                <span className="text-[10px] font-mono text-slate-400 shrink-0">{tr.durationMs}ms</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function EvidenceBlock({ evidence }: { evidence: EvidenceRecord[] }) {
  const [expanded, setExpanded] = useState(false)
  if (evidence.length === 0) return null
  const last = evidence[evidence.length - 1]
  return (
    <div className={`rounded-xl border px-3.5 py-2.5 text-xs ${last.ok ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/50'}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <FileCheck2 size={13} className={last.ok ? 'text-emerald-600 shrink-0' : 'text-amber-600 shrink-0'} />
          <span className={`font-semibold ${last.ok ? 'text-emerald-900' : 'text-amber-900'}`}>
            实证验收凭证（{last.ok ? '通过' : `退出码 ${last.exitCode}`}）
          </span>
          <span className="font-mono text-[11px] text-slate-600 truncate">{last.command}</span>
          <span className="text-[10.5px] font-mono text-slate-400 shrink-0">{last.durationMs}ms</span>
        </div>
        {last.snippet && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-[11px] text-slate-600 hover:text-slate-900 underline whitespace-nowrap shrink-0"
          >
            {expanded ? '收起实证输出' : '查看实证输出'}
          </button>
        )}
      </div>
      {expanded && last.snippet && (
        <pre className="mt-2 rounded-lg bg-slate-900 text-slate-100 p-2.5 text-[11px] font-mono overflow-x-auto max-h-40 whitespace-pre-wrap">
          {last.snippet}
        </pre>
      )}
    </div>
  )
}

export default function ChatThreadView({
  thread,
  repo,
  repos = [],
  settings,
  skills,
  prefillSkillId,
  running,
  liveTraces,
  inspectorOpen,
  concurrentConflicts = [],
  onToggleInspector,
  onOpenReview,
  onAssignRepo,
  onToggleWorktreeIsolated,
  onCompactContext,
  onHandoverNewThread,
  onChangeWriteMode,
  onToggleAlignFirst,
  onSend,
  onCancel,
  onResolveCommand,
  onResolveAlignment,
  onResumeCheckpoint,
  onDiscardCheckpoint,
  onShareThread,
  onArchiveThread,
  onDeleteThread,
  onRetryLast,
  quoteSeed,
  handoverSeed,
  onClearPrefillSkill,
  onOpenSettings,
  onOpenOnboarding,
}: Props) {
  const [input, setInput] = useState('')
  const [mentionedFiles, setMentionedFiles] = useState<string[]>([])
  const [selectedSkillId, setSelectedSkillId] = useState('')
  const [repoFiles, setRepoFiles] = useState<string[]>([])
  const [picker, setPicker] = useState<'none' | 'at' | 'slash'>('none')
  const [pickerQuery, setPickerQuery] = useState('')
  const [enhancing, setEnhancing] = useState(false)
  const [termPreview, setTermPreview] = useState<TerminologyEnhancement | null>(null)
  const [alignCustom, setAlignCustom] = useState('')
  const [ctxMenuOpen, setCtxMenuOpen] = useState(false)
  const [changedOpen, setChangedOpen] = useState(true)

  const ctxStats = useMemo(
    () =>
      computeThreadContextStats({
        thread,
        settings,
        skills,
        inputDraft: input,
        mentionedFiles,
      }),
    [thread, settings, skills, input, mentionedFiles],
  )

  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const route = settings.routes.coding
  const prov = settings.providers.find((p) => p.id === route.providerId && p.enabled)
  const modelReady = Boolean(prov && route.model && (prov.isLocal || prov.apiKey.trim()))

  const enabledSkills = useMemo(() => skills.filter((s) => s.enabled), [skills])
  const activeSkill = enabledSkills.find((s) => s.id === selectedSkillId)

  useEffect(() => {
    if (!repo?.path) {
      setRepoFiles([])
      return
    }
    void scanProjectFiles(repo.path).then((res) => {
      if (res.ok) setRepoFiles(res.files)
    })
  }, [repo?.path])

  const draftMapRef = useRef<Map<string, string>>(new Map())

  useEffect(() => {
    if (handoverSeed && handoverSeed.threadId === thread.id) {
      draftMapRef.current.set(thread.id, handoverSeed.text)
      setInput(handoverSeed.text)
    } else {
      setInput(draftMapRef.current.get(thread.id) ?? '')
    }
    setMentionedFiles([])
    setSelectedSkillId('')
    setPicker('none')
    setCtxMenuOpen(false)
    setTermPreview(null)
  }, [thread.id])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [thread.id, thread.messages.length, liveTraces.length, running])

  useEffect(() => {
    if (!quoteSeed?.text) return
    setInput((prev) => {
      const quoted = `> ${quoteSeed.text.trim().replace(/\n/g, '\n> ')}\n\n`
      const next = prev.trim() ? `${prev.trimEnd()}\n\n${quoted}` : quoted
      draftMapRef.current.set(thread.id, next)
      return next
    })
    textareaRef.current?.focus()
  }, [quoteSeed?.id])

  useEffect(() => {
    if (!handoverSeed?.text || handoverSeed.threadId !== thread.id) return
    draftMapRef.current.set(thread.id, handoverSeed.text)
    setInput(handoverSeed.text)
    textareaRef.current?.focus()
  }, [handoverSeed?.id])

  useEffect(() => {
    if (!prefillSkillId) return
    const sk = enabledSkills.find((s) => s.id === prefillSkillId)
    if (sk) {
      setSelectedSkillId(sk.id)
      setInput(sk.promptTemplate)
      textareaRef.current?.focus()
    }
    onClearPrefillSkill?.()
  }, [prefillSkillId])

  const handleTextChange = (val: string) => {
    draftMapRef.current.set(thread.id, val)
    setInput(val)
    const slashMatch = val.match(/^\/([^\s]*)$/)
    const atMatch = val.match(/(?:^|\s)@([^\s@]*)$/)
    if (slashMatch) {
      setPicker('slash')
      setPickerQuery(slashMatch[1])
    } else if (atMatch) {
      setPicker('at')
      setPickerQuery(atMatch[1])
    } else {
      setPicker('none')
      setPickerQuery('')
    }
  }

  const pickFile = (file: string) => {
    if (!mentionedFiles.includes(file)) {
      setMentionedFiles((prev) => [...prev, file].slice(0, 8))
    }
    setInput((prev) => prev.replace(/(?:^|\s)@[^\s@]*$/, (m) => (m.startsWith(' ') ? ' ' : '')))
    setPicker('none')
    textareaRef.current?.focus()
  }

  const pickSkill = (sk: Skill) => {
    setSelectedSkillId(sk.id)
    setInput((prev) => {
      const stripped = prev.replace(/^\/[^\s]*/, '').trim()
      return stripped ? stripped : sk.promptTemplate
    })
    setPicker('none')
    textareaRef.current?.focus()
  }

  const submit = () => {
    const trimmed = input.trim()
    if (!trimmed || running || !repo || !modelReady) return
    onSend({ text: trimmed, mentionedFiles, skill: activeSkill })
    draftMapRef.current.delete(thread.id)
    setInput('')
    setMentionedFiles([])
    setSelectedSkillId('')
    setTermPreview(null)
    setPicker('none')
  }

  const runEnhance = async () => {
    const raw = input.trim()
    if (!raw || enhancing || !modelReady) return
    setEnhancing(true)
    try {
      const res = await enhancePromptWithTerminology(raw, settings)
      setTermPreview(res)
    } finally {
      setEnhancing(false)
    }
  }

  const filteredFiles = repoFiles
    .filter((f) => f.toLowerCase().includes(pickerQuery.toLowerCase()))
    .slice(0, 12)
  const filteredSkills = enabledSkills.filter((s) => s.name.toLowerCase().includes(pickerQuery.toLowerCase()))

  return (
    <main className="flex-1 min-w-0 flex flex-col bg-white">
      <div className="h-11 shrink-0 px-3 sm:px-5 border-b border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <h1 className="text-[13.5px] font-semibold text-slate-900 truncate">{thread.title || '新对话'}</h1>
          {thread.archived && (
            <span className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-100 text-[10px] text-slate-500 whitespace-nowrap shrink-0">
              已归档
            </span>
          )}
          {thread.messages.length === 0 && repos.length > 1 && onAssignRepo ? (
            <label className="hidden sm:inline-flex items-center gap-1 px-2 h-6 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-700 shrink-0">
              <FolderGit2 size={11} className="text-slate-400 shrink-0" />
              <select
                aria-label="选择本对话所属项目"
                value={repo?.id ?? ''}
                onChange={(e) => onAssignRepo(e.target.value)}
                className="bg-transparent outline-none cursor-pointer pr-1"
              >
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.branch}
                  </option>
                ))}
              </select>
            </label>
          ) : repo ? (
            <span className="hidden lg:inline-flex px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-600 items-center gap-1 whitespace-nowrap shrink-0 max-w-[200px] truncate">
              <GitBranch size={11} className="text-slate-400 shrink-0" />
              <span className="truncate">{repo.name} · {repo.branch}</span>
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenSettings}
            className={`h-7 px-2 sm:px-2.5 rounded-md border text-[11px] inline-flex items-center gap-1.5 whitespace-nowrap max-w-[130px] sm:max-w-[220px] transition ${
              modelReady
                ? 'border-slate-200 bg-[#FBFBFC] text-slate-600 hover:bg-slate-100'
                : 'border-amber-300 bg-amber-50 text-amber-800'
            }`}
          >
            <Cpu size={11} className="shrink-0" />
            <span className="font-mono truncate">{modelReady ? `${prov?.name} / ${route.model}` : '先配置模型'}</span>
          </button>

          {onShareThread && (
            <button
              type="button"
              onClick={onShareThread}
              title="分享 / 导出对话"
              aria-label="分享对话"
              className="h-7 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Share2 size={11} />
              <span className="hidden xl:inline">分享</span>
            </button>
          )}
          {onArchiveThread && (
            <button
              type="button"
              onClick={onArchiveThread}
              title={thread.archived ? '取消归档' : '归档对话'}
              aria-label={thread.archived ? '取消归档' : '归档对话'}
              className="h-7 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
            >
              {thread.archived ? <ArchiveRestore size={11} /> : <Archive size={11} />}
              <span className="hidden xl:inline">{thread.archived ? '还原' : '归档'}</span>
            </button>
          )}
          {onDeleteThread && (
            <button
              type="button"
              onClick={onDeleteThread}
              title="删除当前对话"
              aria-label="删除当前对话"
              className="h-7 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-500 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Trash2 size={11} />
            </button>
          )}

          {!inspectorOpen && (
            <button
              type="button"
              onClick={onOpenReview ?? onToggleInspector}
              className="h-7 px-2 sm:px-2.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <PanelRightOpen size={12} />
              <span>Review{thread.files.length > 0 ? ` (${thread.files.length})` : ''}</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 sm:py-6">
        {!repo ? (
          <div className="h-full flex items-center justify-center">
            <div className="max-w-[460px] w-full rounded-2xl border border-slate-200 bg-[#FBFBFC] p-7 text-center space-y-4">
              <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 grid place-items-center mx-auto text-blue-600">
                <FolderPlus size={22} />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">先选择一个本地项目文件夹</h2>
                <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                  接入项目后，就可以像使用 Codex 一样直接用自然语言让 Agent 搜索源码、改写文件、运行检查并审阅 Diff。
                </p>
              </div>
              <button
                onClick={onOpenOnboarding}
                className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700 inline-flex items-center gap-1.5"
              >
                <FolderPlus size={14} /> 选择本地项目文件夹
              </button>
            </div>
          </div>
        ) : thread.messages.length === 0 ? (
          <div className="max-w-[680px] mx-auto pt-8 space-y-6 fade-up">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-slate-200 bg-[#FBFBFC] text-[11px] text-slate-600">
                <Sparkles size={12} className="text-blue-600" />
                <span>自主多步编码 Agent · 支持连续多轮对话</span>
              </div>
              <h2 className="text-[22px] font-bold text-slate-900 tracking-tight">今天想在 {repo.name} 里做什么？</h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                直接输入自然语言描述需求或贴入报错，Agent 会自主搜索源码、读取上下文、编辑文件并跑校验命令；也可以敲 <kbd className="px-1 py-0.5 rounded border bg-slate-50 font-mono text-[10px]">@</kbd> 引用文件，或敲 <kbd className="px-1 py-0.5 rounded border bg-slate-50 font-mono text-[10px]">/</kbd> 套用技能模板。
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {starters.map((st) => (
                <button
                  key={st.label}
                  type="button"
                  onClick={() => {
                    setInput(st.prompt)
                    textareaRef.current?.focus()
                  }}
                  className="text-left rounded-xl border border-slate-200 bg-[#FBFBFC] hover:bg-white hover:border-slate-400 px-4 py-3 transition"
                >
                  <div className="text-xs font-semibold text-slate-900">{st.label}</div>
                  <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">{st.prompt}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-[740px] mx-auto space-y-5">
            {thread.messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end fade-up">
                  <div className="max-w-[94%] sm:max-w-[85%] rounded-2xl border border-slate-200 bg-[#F7F8FA] px-4 py-3 space-y-2">
                    {(m.skillName || (m.mentionedFiles && m.mentionedFiles.length > 0)) && (
                      <div className="flex flex-wrap gap-1.5">
                        {m.skillName && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[10.5px] text-emerald-800">
                            <Zap size={10} /> /{m.skillName}
                          </span>
                        )}
                        {m.mentionedFiles?.map((f) => (
                          <span key={f} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10.5px] font-mono text-slate-600">
                            <FileCode2 size={10} /> {f}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="text-[13px] text-slate-900 whitespace-pre-wrap leading-relaxed">{m.content}</div>
                  </div>
                </div>
              ) : (
                <div key={m.id} className="space-y-2.5 fade-up">
                  {m.traces && m.traces.length > 0 && <TraceBlock traces={m.traces} />}
                  {m.error ? (
                    <div className="rounded-xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-xs text-rose-800 space-y-2">
                      <div className="flex items-start gap-2">
                        <AlertCircle size={14} className="shrink-0 mt-0.5 text-rose-600" />
                        <div className="min-w-0 flex-1 space-y-1">
                          {m.errorCode && (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-rose-100 border border-rose-200 text-[10px] font-semibold text-rose-800">
                              {errorCodeMeta[m.errorCode] ?? '上游异常'}
                            </span>
                          )}
                          <div className="whitespace-pre-wrap break-words leading-relaxed">{m.error}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pl-5">
                        {onRetryLast && (
                          <button
                            type="button"
                            onClick={onRetryLast}
                            className="h-7 px-2.5 rounded-md bg-white border border-rose-200 text-[11px] font-medium text-rose-800 hover:bg-rose-100/70 inline-flex items-center gap-1"
                          >
                            <RotateCcw size={11} /> 重试上一条指令
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={onOpenSettings}
                          className="h-7 px-2.5 rounded-md bg-white border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                        >
                          <Cpu size={11} /> 检查模型/限流配置
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[13.5px] text-slate-800 space-y-1">{renderFormattedText(m.content)}</div>
                  )}
                  {m.editedFiles && m.editedFiles.length > 0 && (
                    <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-[#FBFBFC] text-[11.5px] text-slate-700">
                      <FileDiff size={12} className="text-blue-600 shrink-0" />
                      <span>Changed ({m.editedFiles.length})：</span>
                      <span className="font-mono text-[11px] text-slate-600">{m.editedFiles.join(', ')}</span>
                      <button
                        type="button"
                        onClick={onOpenReview ?? onToggleInspector}
                        className="ml-1 px-2 py-0.5 rounded bg-slate-900 text-white text-[10.5px] font-medium hover:bg-slate-700"
                      >
                        Review →
                      </button>
                    </div>
                  )}
                  {m.evidence && m.evidence.length > 0 && <EvidenceBlock evidence={m.evidence} />}
                  {m.unverifiedEdits && (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 text-[11px] text-amber-800">
                      <AlertCircle size={12} /> 本轮修改尚未经过命令实证校验，建议在右侧先跑 Worktree 预演
                    </div>
                  )}
                </div>
              ),
            )}

            {running && (
              <div className="space-y-2.5 fade-up">
                <TraceBlock traces={liveTraces} live />
                {liveTraces.length === 0 && (
                  <div className="inline-flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 size={13} className="animate-spin text-blue-600" />
                    <span>Agent 正在思考下一步动作…</span>
                  </div>
                )}
              </div>
            )}

            {!running && thread.pendingAlignment && onResolveAlignment && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3 fade-up">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-900">
                    <Compass size={14} className="text-blue-600 shrink-0" />
                    <span>动手前目标对齐（只读确认中）</span>
                  </div>
                  <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">1 问 1 答</span>
                </div>
                <div className="rounded-lg border border-blue-200/70 bg-white px-3 py-2 text-xs text-slate-700 leading-relaxed">
                  <span className="text-[11px] font-semibold text-blue-700 block mb-0.5">Agent 复述的理解：</span>
                  {thread.pendingAlignment.restatedGoal}
                </div>
                <div className="text-xs font-semibold text-slate-900">{thread.pendingAlignment.question}</div>
                <div className="flex flex-wrap gap-1.5">
                  {thread.pendingAlignment.options.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => onResolveAlignment(opt, false)}
                      className="px-3 py-1.5 rounded-lg border border-blue-200 bg-white hover:border-slate-900 hover:bg-slate-50 text-xs text-slate-800 text-left transition"
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    value={alignCustom}
                    onChange={(e) => setAlignCustom(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && alignCustom.trim()) {
                        const txt = alignCustom.trim()
                        setAlignCustom('')
                        onResolveAlignment(txt, false)
                      }
                    }}
                    placeholder="或输入补充说明（回车继续对齐）..."
                    className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const txt = alignCustom.trim()
                      setAlignCustom('')
                      onResolveAlignment(txt, true)
                    }}
                    className="h-8 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Check size={12} /> 确认对齐，开始动手
                  </button>
                </div>
              </div>
            )}

            {!running && thread.activeRunCheckpoint && onResumeCheckpoint && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-2.5 fade-up">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-900">
                    <Sparkles size={14} className="text-blue-600 shrink-0" />
                    <span>检测到上次任务在执行中途中断（已保存 {thread.activeRunCheckpoint.traces.length} 步进度断点）</span>
                  </div>
                  <span className="text-[10.5px] font-mono text-blue-700">{thread.activeRunCheckpoint.updatedAt}</span>
                </div>
                {thread.activeRunCheckpoint.traces.length > 0 && (
                  <TraceBlock traces={thread.activeRunCheckpoint.traces} />
                )}
                <div className="flex items-center justify-end gap-2 pt-0.5">
                  {onDiscardCheckpoint && (
                    <button
                      type="button"
                      onClick={onDiscardCheckpoint}
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-50"
                    >
                      放弃断点
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onResumeCheckpoint}
                    className="h-8 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700"
                  >
                    从断点继续执行 →
                  </button>
                </div>
              </div>
            )}

            {!running && thread.pendingCommand && onResolveCommand && (
              <div className="rounded-xl border border-amber-300 bg-[#FFF8E6] p-4 space-y-2.5 fade-up">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                    <Terminal size={14} className="text-amber-600 shrink-0" />
                    <span>Agent 请求执行本地命令（安全分级确认）</span>
                  </div>
                  <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">待授权</span>
                </div>
                <div className="rounded-lg bg-slate-900 text-slate-100 px-3 py-2 text-xs font-mono overflow-x-auto">
                  {thread.pendingCommand.command}
                </div>
                <div className="text-xs text-amber-900/80">{thread.pendingCommand.reason}</div>
                <div className="flex items-center justify-end gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onResolveCommand(false)}
                    className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
                  >
                    拒绝执行
                  </button>
                  <button
                    type="button"
                    onClick={() => onResolveCommand(true)}
                    className="h-8 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700"
                  >
                    允许执行并继续
                  </button>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div className="shrink-0 px-3 sm:px-5 pb-3 sm:pb-4 pt-2 border-t border-slate-100 bg-white">
        <div className="max-w-[740px] mx-auto relative">
          {termPreview && (
            <div className="mb-2 rounded-xl border border-slate-200 bg-[#FBFBFC] p-3.5 space-y-2 shadow-sm fade-up">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Wand2 size={13} className="text-blue-600" /> 专业术语润色建议
                </span>
                <button type="button" onClick={() => setTermPreview(null)} className="text-slate-400 hover:text-slate-700">
                  <X size={13} />
                </button>
              </div>
              {termPreview.ok ? (
                <>
                  {termPreview.terms.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {termPreview.terms.map((t, i) => (
                        <span key={i} title={t.note} className="text-[11px] px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700">
                          {t.colloquial ? <span className="text-slate-400 line-through mr-1">{t.colloquial}</span> : null}
                          <b className="text-blue-700">{t.technical}</b>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 leading-relaxed">
                    {termPreview.enhanced}
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setInput(termPreview.enhanced)
                        setTermPreview(null)
                        textareaRef.current?.focus()
                      }}
                      className="h-7 px-3 rounded-md bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-700"
                    >
                      采纳并填入输入框
                    </button>
                  </div>
                </>
              ) : (
                <div className="text-xs text-rose-600">{termPreview.error}</div>
              )}
            </div>
          )}

          {picker !== 'none' && (
            <div className="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-slate-200 bg-white shadow-xl p-1.5 max-h-56 overflow-y-auto z-40 fade-up">
              {picker === 'slash' ? (
                filteredSkills.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-slate-400">没有匹配的技能模板</div>
                ) : (
                  filteredSkills.map((sk) => (
                    <button
                      key={sk.id}
                      type="button"
                      onClick={() => pickSkill(sk)}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900">/{sk.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">{sk.constraints || sk.desc}</div>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">最多 {sk.maxFiles} 文件</span>
                    </button>
                  ))
                )
              ) : filteredFiles.length === 0 ? (
                <div className="px-3 py-2 text-xs text-slate-400">未匹配到项目文件</div>
              ) : (
                filteredFiles.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => pickFile(f)}
                    className="w-full text-left px-3 py-1.5 rounded-lg hover:bg-slate-100 text-xs font-mono text-slate-700 flex items-center gap-2"
                  >
                    <FileCode2 size={12} className="text-slate-400 shrink-0" />
                    <span className="truncate">{f}</span>
                  </button>
                ))
              )}
            </div>
          )}

          {thread.files.length > 0 && (
            <div className="mb-2 rounded-xl border border-slate-200 bg-[#FBFBFC] overflow-hidden fade-up">
              <div className="px-3 py-2 flex items-center justify-between gap-2 bg-white border-b border-slate-100">
                <button
                  type="button"
                  onClick={() => setChangedOpen((v) => !v)}
                  className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 min-w-0"
                >
                  {changedOpen ? <ChevronDown size={13} className="text-slate-400 shrink-0" /> : <ChevronRight size={13} className="text-slate-400 shrink-0" />}
                  <FileDiff size={13} className="text-blue-600 shrink-0" />
                  <span>Changed</span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[10.5px] text-slate-600">
                    {thread.files.length} 个文件
                  </span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap ${
                      thread.applied
                        ? thread.verified
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-blue-50 text-blue-700 border border-blue-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {thread.applied ? (thread.verified ? '已应用并验证' : '已写入工作区') : '待 Review / 应用'}
                  </span>
                  {concurrentConflicts.length > 0 && !thread.applied && (
                    <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 whitespace-nowrap">
                      <AlertTriangle size={10} /> 并发文件重叠
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => (inspectorOpen ? onToggleInspector() : (onOpenReview ?? onToggleInspector)())}
                  className={`h-7 px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition ${
                    inspectorOpen
                      ? 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      : 'bg-slate-900 text-white hover:bg-slate-700'
                  }`}
                >
                  <PanelRightOpen size={11} />
                  <span>{inspectorOpen ? '收起 Review' : 'Review →'}</span>
                </button>
              </div>
              {changedOpen && (
                <div className="max-h-32 overflow-y-auto divide-y divide-slate-100">
                  {thread.files.map((f) => {
                    const { add, del } = countDiffStats(f)
                    const conflict = concurrentConflicts.find((c) => c.file === f.file)
                    return (
                      <button
                        key={f.file}
                        type="button"
                        onClick={onOpenReview ?? onToggleInspector}
                        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition text-[11.5px]"
                      >
                        <span className="font-mono text-slate-700 truncate min-w-0 flex-1">{f.file}</span>
                        <span className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                          {conflict && (
                            <span title={`另一对话「${conflict.threadTitle}」也在修改此文件`} className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1 rounded">
                              冲突预警
                            </span>
                          )}
                          <span className="text-emerald-600">+{add}</span>
                          <span className="text-rose-600">-{del}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {ctxMenuOpen && (
            <div className="mb-2 rounded-xl border border-slate-200 bg-white shadow-lg p-3.5 space-y-2.5 fade-up">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Gauge size={13} className="text-blue-600" />
                  <span>上下文窗口用量 · {formatTokenCount(ctxStats.totalTokens)} / {formatTokenCount(ctxStats.maxTokens)} ({ctxStats.percent}%)</span>
                </div>
                <button type="button" onClick={() => setCtxMenuOpen(false)} className="text-slate-400 hover:text-slate-700">
                  <X size={13} />
                </button>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden flex">
                <div
                  className={`h-full transition-all ${ctxStats.percent >= 72 ? 'bg-amber-500' : ctxStats.percent >= 90 ? 'bg-rose-500' : 'bg-blue-600'}`}
                  style={{ width: `${Math.min(100, ctxStats.percent)}%` }}
                />
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-600">
                <div className="rounded-lg bg-[#FBFBFC] border border-slate-100 px-2.5 py-1.5">
                  <div className="text-slate-400 text-[10px]">系统与技能</div>
                  <div className="font-mono font-semibold text-slate-800">{formatTokenCount(ctxStats.systemTokens)}</div>
                </div>
                <div className="rounded-lg bg-[#FBFBFC] border border-slate-100 px-2.5 py-1.5">
                  <div className="text-slate-400 text-[10px]">历史对话</div>
                  <div className="font-mono font-semibold text-slate-800">{formatTokenCount(ctxStats.historyTokens)}</div>
                </div>
                <div className="rounded-lg bg-[#FBFBFC] border border-slate-100 px-2.5 py-1.5">
                  <div className="text-slate-400 text-[10px]">草稿与 @引用</div>
                  <div className="font-mono font-semibold text-slate-800">{formatTokenCount(ctxStats.draftTokens)}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                <span className="text-emerald-700">
                  ✓ 已启用自动压缩（执行中超过 72% 将自动折叠早期工具输出{ctxStats.compactedTurns > 0 ? `，已压缩 ${ctxStats.compactedTurns} 处` : ''}）
                </span>
                <div className="flex items-center gap-1.5 ml-auto">
                  {onCompactContext && thread.messages.length > 2 && (
                    <button
                      type="button"
                      onClick={() => { onCompactContext(); setCtxMenuOpen(false) }}
                      className="h-7 px-2.5 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    >
                      立即精简历史
                    </button>
                  )}
                  {onHandoverNewThread && thread.messages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => { onHandoverNewThread(); setCtxMenuOpen(false) }}
                      className="h-7 px-2.5 rounded-md bg-slate-900 text-white hover:bg-slate-700"
                    >
                      携带摘要开新对话 →
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm focus-within:border-slate-900 transition overflow-hidden">
            {repoFiles.includes('src-tauri/tauri.conf.json') && thread.writeMode === 'auto' && (
              <div className="px-3.5 py-1.5 bg-blue-50/70 border-b border-blue-100 text-[11px] text-blue-800 flex items-center justify-between gap-2">
                <span className="truncate">
                  正在以「自动写入」修改工作台自身源码：若触发页面重载，断点续传会自动接续任务（推荐用「审阅后写入」在 Worktree 无刷新验证）。
                </span>
              </div>
            )}
            {(activeSkill || mentionedFiles.length > 0) && (
              <div className="px-3.5 pt-2.5 flex flex-wrap gap-1.5">
                {activeSkill && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800">
                    <Zap size={11} /> 已套用「{activeSkill.name}」
                    <button type="button" onClick={() => setSelectedSkillId('')} className="hover:text-rose-600"><X size={11} /></button>
                  </span>
                )}
                {mentionedFiles.map((f) => (
                  <span key={f} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-mono text-slate-700">
                    @{f}
                    <button type="button" onClick={() => setMentionedFiles((p) => p.filter((x) => x !== f))} className="hover:text-rose-600"><X size={11} /></button>
                  </span>
                ))}
              </div>
            )}

            <textarea
              ref={textareaRef}
              rows={2}
              value={input}
              onChange={(e) => handleTextChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && picker !== 'none') {
                  setPicker('none')
                  return
                }
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submit()
                }
              }}
              disabled={!repo}
              placeholder={
                repo
                  ? '输入任何开发需求、Bug 报错或代码问题（Enter 发送，@ 引用文件，/ 唤起技能）...'
                  : '请先接入本地项目文件夹...'
              }
              className="w-full px-3.5 pt-3 pb-2 bg-transparent outline-none text-[13px] leading-relaxed resize-none placeholder:text-slate-400"
            />

            <div className="px-3 pb-2.5 flex items-end justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => onChangeWriteMode('patch')}
                    title="先在右侧审阅 Diff，点击「应用补丁」再写入本地文件"
                    className={`px-2 h-6 rounded-md transition whitespace-nowrap ${
                      thread.writeMode === 'patch' ? 'bg-white text-slate-900 font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    审阅后写入
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeWriteMode('auto')}
                    title="Agent 修改直接写入本地工作区（保留备份支持一键回滚）"
                    className={`px-2 h-6 rounded-md transition whitespace-nowrap ${
                      thread.writeMode === 'auto' ? 'bg-white text-blue-700 font-semibold shadow-sm' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    自动写入
                  </button>
                </div>

                {onToggleAlignFirst && (
                  <button
                    type="button"
                    onClick={onToggleAlignFirst}
                    title="开启后 Agent 动手改代码前先复述目标并每次问 1 个澄清问题"
                    className={`h-7 px-2 rounded-md border text-[11px] inline-flex items-center gap-1 whitespace-nowrap transition ${
                      thread.alignFirst
                        ? 'border-blue-300 bg-blue-50 text-blue-700 font-medium'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Compass size={11} /> 先对齐
                  </button>
                )}

                <button
                  type="button"
                  disabled={!repo || !modelReady || !input.trim() || enhancing}
                  onClick={() => void runEnhance()}
                  title="借 AI 将大白话转成精准工程术语"
                  className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                >
                  {enhancing ? <Loader2 size={11} className="animate-spin text-blue-600" /> : <Wand2 size={11} className="text-blue-600" />}
                  <span>术语润色</span>
                </button>

                <button
                  type="button"
                  disabled={!repo}
                  onClick={() => { setPicker(picker === 'at' ? 'none' : 'at'); setPickerQuery('') }}
                  className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                >
                  <AtSign size={11} /> 文件
                </button>
                <button
                  type="button"
                  disabled={!repo || enabledSkills.length === 0}
                  onClick={() => { setPicker(picker === 'slash' ? 'none' : 'slash'); setPickerQuery('') }}
                  className="h-7 px-2 rounded-md border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                >
                  <Slash size={11} /> 技能
                </button>
                {repo?.hasGit && repo?.hasCommits && onToggleWorktreeIsolated && (
                  <button
                    type="button"
                    onClick={onToggleWorktreeIsolated}
                    title="开启后该任务在独立的 Git Worktree 沙箱目录运行，与其它并发任务完全隔离，不互相踩文件也不触发热重载"
                    className={`h-7 px-2 rounded-md border text-[11px] inline-flex items-center gap-1 whitespace-nowrap transition ${
                      thread.worktreeIsolated || thread.worktreePath
                        ? 'border-blue-300 bg-blue-50 text-blue-700 font-medium'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Shield size={11} /> Worktree 隔离
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setCtxMenuOpen((v) => !v)}
                  title="查看当前对话上下文占用、自动压缩阈值（72%）或手动精简/交接新对话"
                  className={`h-7 px-2 rounded-md border text-[11px] inline-flex items-center gap-1 whitespace-nowrap transition ${
                    ctxStats.percent >= 72
                      ? 'border-amber-300 bg-amber-50 text-amber-800 font-medium'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Gauge size={11} />
                  <span className="font-mono">{formatTokenCount(ctxStats.totalTokens)}/{formatTokenCount(ctxStats.maxTokens)}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 shrink-0 ml-auto">
                {running ? (
                  <button
                    type="button"
                    onClick={onCancel}
                    className="h-8 px-3 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Square size={11} fill="currentColor" /> 停止
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!repo || !modelReady || !input.trim()}
                    onClick={submit}
                    className="h-8 px-3 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ArrowUp size={13} /> 发送
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
