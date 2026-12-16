import { useEffect, useMemo, useRef, useState } from 'react'
import { BranchPopover } from './BranchPopover'
import { Tooltip } from './ui/Tooltip'
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowRight,
  ArrowUp,
  AtSign,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Coins,
  Compass,
  Copy,
  Cpu,
  FileCheck2,
  FileCode2,
  FileDiff,
  FolderGit2,
  FolderPlus,
  FolderTree,
  Gauge,
  GitFork,
  GitPullRequest,
  Globe,
  ImagePlus,
  Loader2,
  MessageSquare,
  PanelRightOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Rocket,
  RotateCcw,
  Share2,
  Shield,
  ShieldCheck,
  Slash,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Users,
  Wand2,
  X,
  Zap,
} from 'lucide-react'
import type { AgentThread, DiffFile, EvidenceRecord, ImageAttachment, ProviderErrorCode, RepoItem, Skill, ToolTraceItem, WorkbenchSettings, WriteMode } from '../types/agent'
import { enhancePromptWithTerminology, type TerminologyEnhancement } from '../utils/agentLoop'
import { computeThreadContextStats, computeUsageCost, formatCost, formatTokenCount } from '../utils/contextManager'
import { scanProjectFiles, setBrowserOccluded } from '../utils/desktopApi'
import { copyTextToClipboard } from '../utils/threadShare'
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
  runningCmd?: { runId?: string; command: string; output: string; running: boolean } | null
  onKillCommand?: (runId: string) => void
  inspectorOpen: boolean
  concurrentConflicts?: { file: string; threadTitle: string }[]
  onToggleInspector: () => void
  onOpenFiles?: () => void
  onOpenReview?: () => void
  onOpenBrowser?: () => void
  onRestoreSnapshot?: () => void
  onSwitchToCodingMode?: () => void
  onAssignRepo?: (repoId: string) => void
  onToggleWorktreeIsolated?: () => void
  onToggleMultiAgent?: () => void
  onCompactContext?: () => void
  onHandoverNewThread?: () => void
  onChangeWriteMode: (mode: WriteMode) => void
  onToggleAlignFirst?: () => void
  onSend: (params: { text: string; mentionedFiles: string[]; images?: ImageAttachment[]; skill?: Skill }) => void
  onCancel: () => void
  onResolveCommand?: (approved: boolean) => void
  onResolveAlignment?: (reply: string, startCoding: boolean) => void
  onResumeCheckpoint?: () => void
  onDiscardCheckpoint?: () => void
  onShareThread?: () => void
  onArchiveThread?: () => void
  onDeleteThread?: () => void
  onTogglePinThread?: () => void
  onRenameThread?: () => void
  onForkFromMessage?: (messageId: string) => void
  onBranchChanged?: (branch: string, notice: string, ok?: boolean) => void
  chatFindQuery?: string
  onRetryLast?: () => void
  quoteSeed?: { id: number; text: string }
  handoverSeed?: { id: number; threadId: string; text: string }
  mentionSeed?: { id: number; file: string }
  onClearPrefillSkill?: () => void
  onChangeCodingRoute?: (patch: { providerId?: string; model?: string; strength?: 'low' | 'medium' | 'high' | 'max' }) => void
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
  {
    label: '定位并修复报错',
    prompt: '请先运行类型/构建检查或扫描关键代码，帮我找出当前项目的报错并修复。',
    icon: Bug,
    badgeCls: 'bg-rose-50 text-rose-600 border-rose-200/70',
  },
  {
    label: '梳理项目结构',
    prompt: '扫描当前仓库文件结构，告诉我核心模块入口和主要数据流是怎么设计的。',
    icon: FolderTree,
    badgeCls: 'bg-blue-50 text-blue-600 border-blue-200/70',
  },
  {
    label: '开发一个新功能',
    prompt: '我想新增一个功能：',
    icon: Rocket,
    badgeCls: 'bg-emerald-50 text-emerald-600 border-emerald-200/70',
  },
  {
    label: 'Code Review 改动',
    prompt: '请检查当前 git diff 或核心组件中是否存在空值边界、并发或性能隐患。',
    icon: GitPullRequest,
    badgeCls: 'bg-amber-50 text-amber-600 border-amber-200/70',
  },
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

function CodeBlockCard({
  rawHeader,
  code,
  onLocateFile,
}: {
  rawHeader: string
  code: string
  onLocateFile?: (file: string) => void
}) {
  const [copied, setCopied] = useState(false)
  const firstLine = code.split('\n')[0]?.trim() || ''
  const pathMatch =
    rawHeader.match(/(?:^|\s)([\w./-]+\.(?:ts|tsx|js|jsx|py|rs|go|css|html|json|md|sql|sh|yaml|yml))\b/i) ||
    firstLine.match(/^(?:\/\/|#|\/\*)\s*([\w./-]+\.(?:ts|tsx|js|jsx|py|rs|go|css|html|json|md|sql|sh|yaml|yml))\b/i)
  const detectedPath = pathMatch ? pathMatch[1] : ''
  const lang = rawHeader.split(/\s+/)[0] || 'code'

  return (
    <div className="my-2 rounded-xl border border-slate-800/80 bg-[#181C24] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#1E222B] text-[10.5px] text-slate-300 border-b border-slate-700/70">
        <span className="font-mono truncate">{detectedPath || lang}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {detectedPath && onLocateFile && (
            <button
              type="button"
              onClick={() => onLocateFile(detectedPath)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-700/80 hover:bg-slate-600 text-slate-100 transition"
            >
              <FolderTree size={10} /> 在文件树打开
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(code)
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1500)
            }}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-700/80 hover:bg-slate-600 text-slate-100 transition"
          >
            {copied ? <Check size={10} className="text-emerald-400" /> : <Copy size={10} />}
            {copied ? '已复制' : '复制代码'}
          </button>
        </div>
      </div>
      <pre className="p-3 text-[12px] font-mono text-slate-100 overflow-x-auto leading-relaxed">
        {code}
      </pre>
    </div>
  )
}

function renderFormattedText(text: string, onLocateFile?: (file: string) => void) {
  const segments = text.split(/(```[\s\S]*?(?:```|$))/g)
  return segments.map((seg, si) => {
    if (seg.startsWith('```')) {
      const headerMatch = seg.match(/^```([^\n]*)\n?/)
      const rawHeader = (headerMatch?.[1] ?? '').trim()
      const inner = seg.replace(/^```[^\n]*\n?/, '').replace(/`{1,3}$/, '').trimEnd()
      return <CodeBlockCard key={si} rawHeader={rawHeader} code={inner} onLocateFile={onLocateFile} />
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
    <div className="rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-700 hover:bg-slate-50/80 transition text-left"
      >
        {live ? (
          <Loader2 size={14} className="animate-spin text-[#4268E8] shrink-0" />
        ) : open ? (
          <ChevronDown size={14} className="text-slate-400 shrink-0" />
        ) : (
          <ChevronRight size={14} className="text-slate-400 shrink-0" />
        )}
        <span className="font-semibold text-slate-900">
          {live ? `工具执行过程（执行中 · ${traces.length} 步）` : `工具执行过程（${traces.length} 步已完成）`}
        </span>
        <span className="text-[11px] text-slate-400 truncate flex-1">
          {traces[traces.length - 1]?.label}
        </span>
      </button>

      {open && (
        <div className="px-3.5 pb-3 pt-2 border-t border-slate-100 space-y-2 bg-[#FAFBFD]">
          {traces.map((tr, idx) => tr.worker ? <WorkerProgressCard key={tr.id} trace={tr} /> : (
            <div key={tr.id} className="flex items-start gap-2 text-[12px]">
              {tr.status === 'running' ? (
                <Loader2 size={13} className="animate-spin text-[#4268E8] shrink-0 mt-0.5" />
              ) : tr.status === 'error' ? (
                <AlertCircle size={13} className="text-rose-500 shrink-0 mt-0.5" />
              ) : tr.tool === 'sub_agent' ? (
                <Users size={13} className="text-[#4268E8] shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" />
              )}
              <span className="font-medium text-slate-800 shrink-0">{idx + 1}. {tr.label}</span>
              <span className="font-mono text-[11px] text-slate-500 truncate min-w-0 flex-1">{tr.detail}</span>
              {tr.durationMs !== undefined && (
                <span className="text-[10.5px] font-mono text-emerald-600 shrink-0">{(tr.durationMs / 1000).toFixed(1)} s</span>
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
          {last.snippet.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')}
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
  runningCmd,
  onKillCommand,
  inspectorOpen,
  concurrentConflicts = [],
  onToggleInspector,
  onOpenFiles,
  onOpenReview,
  onOpenBrowser,
  onRestoreSnapshot,
  onSwitchToCodingMode,
  onAssignRepo,
  onToggleWorktreeIsolated,
  onToggleMultiAgent,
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
  onTogglePinThread,
  onRenameThread,
  onForkFromMessage,
  onBranchChanged,
  chatFindQuery = '',
  onRetryLast,
  quoteSeed,
  handoverSeed,
  mentionSeed,
  onClearPrefillSkill,
  onChangeCodingRoute,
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
  const [checkedTodoIds, setCheckedTodoIds] = useState<Record<string, boolean>>({})
  const [ctxMenuOpen, setCtxMenuOpen] = useState(false)
  const [changedOpen, setChangedOpen] = useState(false)
  const [titleMenuOpen, setTitleMenuOpen] = useState(false)
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [modelSearch, setModelSearch] = useState('')
  const [attachedImages, setAttachedImages] = useState<ImageAttachment[]>([])
  const [previewImg, setPreviewImg] = useState<ImageAttachment | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleCopyMessage = async (id: string, text: string) => {
    const ok = await copyTextToClipboard(text)
    if (ok) {
      setCopiedMsgId(id)
      window.setTimeout(() => setCopiedMsgId((cur) => (cur === id ? null : cur)), 1600)
    }
  }

  useEffect(() => {
    setBrowserOccluded('chat-popover', titleMenuOpen || toolsMenuOpen || modelMenuOpen || ctxMenuOpen)
    return () => setBrowserOccluded('chat-popover', false)
  }, [titleMenuOpen, toolsMenuOpen, modelMenuOpen, ctxMenuOpen])

  useEffect(() => {
    if (!titleMenuOpen && !toolsMenuOpen && !modelMenuOpen) return
    const close = () => { setTitleMenuOpen(false); setToolsMenuOpen(false); setModelMenuOpen(false) }
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [titleMenuOpen, toolsMenuOpen, modelMenuOpen])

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
    if (!mentionSeed?.file) return
    setMentionedFiles((prev) => (prev.includes(mentionSeed.file) ? prev : [...prev, mentionSeed.file].slice(0, 8)))
    textareaRef.current?.focus()
  }, [mentionSeed?.id])

  const appendImageFiles = (files: FileList | File[]) => {
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, 4)
    for (const file of imgs) {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result !== 'string') return
        const item: ImageAttachment = {
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name || '粘贴截图.png',
          mimeType: file.type || 'image/png',
          dataUrl: reader.result,
        }
        setAttachedImages((prev) => [...prev, item].slice(0, 4))
      }
      reader.readAsDataURL(file)
    }
  }

  useEffect(() => {
    if (handoverSeed && handoverSeed.threadId === thread.id) {
      draftMapRef.current.set(thread.id, handoverSeed.text)
      setInput(handoverSeed.text)
    } else {
      setInput(draftMapRef.current.get(thread.id) ?? '')
    }
    setMentionedFiles([])
    setAttachedImages([])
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
    if ((!trimmed && attachedImages.length === 0) || running || !repo || !modelReady) return
    onSend({
      text: trimmed || '请分析我附加的图片并给出修改建议。',
      mentionedFiles,
      images: attachedImages.length > 0 ? attachedImages : undefined,
      skill: activeSkill,
    })
    draftMapRef.current.delete(thread.id)
    setInput('')
    setMentionedFiles([])
    setAttachedImages([])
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
      <div className="h-10 shrink-0 px-3 sm:px-5 border-b border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 relative">
          <Tooltip content="点击管理对话（重命名 / 置顶 / 分享 / 归档 / 删除）" className="min-w-0 shrink">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setTitleMenuOpen((v) => !v) }}
              className="inline-flex items-center gap-1.5 px-2 py-1 -ml-1.5 rounded-lg hover:bg-slate-100 text-[13.5px] font-semibold text-slate-900 min-w-0 max-w-[180px] sm:max-w-[260px] transition"
            >
              <MessageSquare size={14} className="text-slate-500 shrink-0" />
              <span className="truncate">{thread.title || '新对话'}</span>
              <ChevronDown size={13} className="text-slate-400 shrink-0" />
            </button>
          </Tooltip>

          {titleMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute left-0 top-9 z-40 w-44 rounded-xl border border-slate-200 bg-white shadow-xl p-1 text-xs text-slate-700 fade-up"
            >
              {onRenameThread && (
                <button
                  type="button"
                  onClick={() => { onRenameThread(); setTitleMenuOpen(false) }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
                >
                  <Pencil size={12} /><span>重命名对话</span>
                </button>
              )}
              {onTogglePinThread && (
                <button
                  type="button"
                  onClick={() => { onTogglePinThread(); setTitleMenuOpen(false) }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
                >
                  {thread.pinned ? <PinOff size={12} /> : <Pin size={12} />}
                  <span>{thread.pinned ? '取消置顶' : '置顶对话'}</span>
                </button>
              )}
              {onShareThread && (
                <button
                  type="button"
                  onClick={() => { onShareThread(); setTitleMenuOpen(false) }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
                >
                  <Share2 size={12} /><span>分享 / 导出</span>
                </button>
              )}
              {onArchiveThread && (
                <button
                  type="button"
                  onClick={() => { onArchiveThread(); setTitleMenuOpen(false) }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
                >
                  {thread.archived ? <ArchiveRestore size={12} /> : <Archive size={12} />}
                  <span>{thread.archived ? '取消归档' : '归档对话'}</span>
                </button>
              )}
              {onDeleteThread && (
                <>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => { onDeleteThread(); setTitleMenuOpen(false) }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-rose-50 text-rose-600 text-left"
                  >
                    <Trash2 size={12} /><span>删除对话</span>
                  </button>
                </>
              )}
            </div>
          )}

          {thread.archived && (
            <span className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-100 text-[10px] text-slate-500 whitespace-nowrap shrink-0">
              已归档
            </span>
          )}
          {thread.messages.length === 0 && repos.length > 1 && onAssignRepo ? (
            <label className="hidden sm:inline-flex items-center gap-1 px-2 h-6 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-700 min-w-0 max-w-[160px]">
              <FolderGit2 size={11} className="text-slate-400 shrink-0" />
              <select
                aria-label="选择本对话所属项目"
                value={repo?.id ?? ''}
                onChange={(e) => onAssignRepo(e.target.value)}
                className="bg-transparent outline-none cursor-pointer pr-1 min-w-0 truncate"
              >
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.branch}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {repo && (
            <div className="hidden sm:block min-w-0 shrink">
              <BranchPopover
                repoPath={repo.path}
                repoName={repo.name}
                currentBranch={thread.branch || repo.branch}
                hasGit={Boolean(repo.hasGit)}
                onBranchChanged={(b, n, ok) => onBranchChanged?.(b, n, ok)}
              />
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {thread.usageTotal && (thread.usageTotal.inputTokens > 0 || thread.usageTotal.outputTokens > 0) && (() => {
            const totalTok = thread.usageTotal.inputTokens + thread.usageTotal.outputTokens
            const { cost, currency } = computeUsageCost(thread.usageTotal, route.model, prov)
            return (
              <Tooltip
                content={`输入 ${thread.usageTotal.inputTokens} / 输出 ${thread.usageTotal.outputTokens}（${thread.usageTotal.calls} 次调用${thread.usageTotal.estimated ? '，含局部估算' : ''}）`}
              >
                <span className="hidden md:inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 bg-[#FBFBFC] text-[10.5px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                  <Coins size={11} className="text-amber-500 shrink-0" />
                  <span>{thread.usageTotal.estimated ? '~' : ''}{formatTokenCount(totalTok)} · {formatCost(cost, currency)}</span>
                </span>
              </Tooltip>
            )
          })()}

          {thread.snapshotRef && onRestoreSnapshot && (
            <Tooltip content={`自动写入前已保存工作区快照 (${thread.snapshotRef.time}) · 点击一键还原`}>
              <button
                type="button"
                onClick={onRestoreSnapshot}
                className="h-7 px-2 rounded-md border border-amber-200 bg-amber-50 text-[11px] text-amber-800 hover:bg-amber-100 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw size={11} />
                <span>还原快照</span>
              </button>
            </Tooltip>
          )}
          {!inspectorOpen && onOpenFiles && (
            <Tooltip content="打开右侧项目文件树（查看 / 搜索 / 引用 / 编辑）">
              <button
                type="button"
                onClick={onOpenFiles}
                aria-label="打开文件树"
                className="h-7 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <FolderTree size={12} />
                <span className="hidden md:inline">Files</span>
              </button>
            </Tooltip>
          )}
          {!inspectorOpen && onOpenBrowser && (
            <Tooltip content="打开右侧内置 Browser 预览窗格">
              <button
                type="button"
                onClick={onOpenBrowser}
                aria-label="打开 Browser 预览"
                className="h-7 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Globe size={12} />
                <span className="hidden md:inline">Browser</span>
              </button>
            </Tooltip>
          )}
          {!inspectorOpen && (
            <Tooltip content="打开右侧变更审查台" side="bottom">
              <button
                type="button"
                onClick={onOpenReview ?? onToggleInspector}
                aria-label="打开变更审查台"
                className="h-7 px-2 sm:px-2.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <PanelRightOpen size={12} />
                <span className="hidden sm:inline">Review{thread.files.length > 0 ? ` (${thread.files.length})` : ''}</span>
              </button>
            </Tooltip>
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
                className="h-9 px-4 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] inline-flex items-center gap-1.5 shadow-sm transition"
              >
                <FolderPlus size={14} /> 选择本地项目文件夹
              </button>
            </div>
          </div>
        ) : thread.messages.length === 0 ? (
          <div className="max-w-[680px] min-h-full mx-auto flex flex-col justify-center py-6 space-y-6 fade-up">
            <div className="space-y-3 text-center">
              <div className="w-11 h-11 rounded-2xl bg-[#EEF2FF] text-[#4268E8] grid place-items-center mx-auto shadow-xs">
                <Sparkles size={22} strokeWidth={2.2} />
              </div>
              <div>
                <h2 className="text-[22px] font-bold text-slate-900 tracking-tight leading-snug">今天想在 {repo.name} 里完成什么？</h2>
                <p className="text-[12.5px] text-slate-500 mt-1">
                  用自然语言描述你的任务，StarArk 将为你规划、执行并交付结果 · 支持 <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 font-mono text-[11px] font-semibold text-slate-700">@</kbd> 引用文件、<kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 font-mono text-[11px] font-semibold text-slate-700">/</kbd> 使用技能
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {starters.map((st) => {
                const StIcon = st.icon
                return (
                  <button
                    key={st.label}
                    type="button"
                    onClick={() => {
                      setInput(st.prompt)
                      textareaRef.current?.focus()
                    }}
                    className="group text-left rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:shadow-[0_6px_16px_-4px_rgba(15,23,42,0.08)] hover:border-slate-300 hover:-translate-y-0.5 p-3.5 transition-all flex items-start gap-3"
                  >
                    <span className={`w-8 h-8 rounded-lg border grid place-items-center shrink-0 mt-0.5 ${st.badgeCls}`}>
                      <StIcon size={15} strokeWidth={2} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13.5px] font-semibold text-slate-900">{st.label}</span>
                        <ArrowRight size={13} className="text-slate-300 group-hover:text-slate-600 group-hover:translate-x-0.5 transition-all shrink-0" />
                      </div>
                      <div className="text-[12px] text-slate-600 mt-1 line-clamp-2 leading-relaxed">{st.prompt}</div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          <div className="max-w-[740px] mx-auto space-y-5">
            {thread.messages.map((m) => {
              const findHit = Boolean(chatFindQuery.trim() && (m.content || m.error || '').toLowerCase().includes(chatFindQuery.trim().toLowerCase()))
              return m.role === 'user' ? (
                <div key={m.id} data-msg-id={m.id} className={`flex flex-col items-end gap-1 fade-up group ${findHit ? 'ring-2 ring-amber-300 rounded-2xl p-1 -m-1' : ''}`}>
                  <div className="max-w-[94%] sm:max-w-[85%] rounded-2xl border border-[#C7D2FE]/70 bg-[#EEF2FF]/75 px-4 py-3 space-y-2">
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
                    {m.images && m.images.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {m.images.map((im) => (
                          <button
                            key={im.id}
                            type="button"
                            onClick={() => setPreviewImg(im)}
                            className="w-16 h-16 rounded-lg overflow-hidden border border-slate-200 bg-white hover:border-blue-400 transition"
                          >
                            <img src={im.dataUrl} alt={im.name} className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="text-[13px] text-slate-900 whitespace-pre-wrap leading-relaxed">{m.content}</div>
                  </div>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition text-[10.5px] text-slate-400 pr-1">
                    <button
                      type="button"
                      onClick={() => void handleCopyMessage(m.id, m.content)}
                      className="px-1.5 py-0.5 rounded hover:bg-slate-100 hover:text-slate-700 inline-flex items-center gap-1"
                    >
                      {copiedMsgId === m.id ? <Check size={10} className="text-emerald-600" /> : <Copy size={10} />}
                      <span>{copiedMsgId === m.id ? '已复制' : '复制'}</span>
                    </button>
                    {onForkFromMessage && (
                      <button
                        type="button"
                        onClick={() => onForkFromMessage(m.id)}
                        className="px-1.5 py-0.5 rounded hover:bg-slate-100 hover:text-slate-700 inline-flex items-center gap-1"
                      >
                        <GitFork size={10} />
                        <span>分支到新聊天</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div key={m.id} data-msg-id={m.id} className={`space-y-2.5 fade-up group ${findHit ? 'ring-2 ring-amber-300 rounded-xl p-2 -m-2 bg-amber-50/20' : ''}`}>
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
                    <div className="text-[13.5px] text-slate-800 space-y-1">
                      {renderFormattedText(m.content, (filePath) => {
                        onOpenFiles?.()
                        window.setTimeout(() => {
                          window.dispatchEvent(new CustomEvent('starark:open-file', { detail: { file: filePath } }))
                        }, 40)
                      })}
                    </div>
                  )}
                  {m.editedFiles && m.editedFiles.length > 0 && (
                    <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-[#FBFBFC] text-[11.5px] text-slate-700">
                      <FileDiff size={12} className="text-blue-600 shrink-0" />
                      <span>Changed ({m.editedFiles.length})：</span>
                      <span className="font-mono text-[11px] text-slate-600">{m.editedFiles.join(', ')}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                          thread.applied ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        {thread.applied ? '已写入工作区' : '待审阅'}
                      </span>
                      <button
                        type="button"
                        onClick={onOpenReview ?? onToggleInspector}
                        className="ml-1 px-2.5 py-0.5 rounded-md bg-[#4268E8] text-white text-[10.5px] font-medium hover:bg-[#3557D0] transition"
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
                  {m.usage && (m.usage.inputTokens > 0 || m.usage.outputTokens > 0) && (() => {
                    const tot = m.usage.inputTokens + m.usage.outputTokens
                    const { cost, currency } = computeUsageCost(m.usage, route.model, prov)
                    return (
                      <div className="text-[10.5px] font-mono text-slate-400 flex items-center gap-2 pt-0.5">
                        <Coins size={11} className="text-amber-500 shrink-0" />
                        <span>
                          本轮 {m.usage.estimated ? '估算 ~' : ''}{formatTokenCount(tot)} tokens（入 {formatTokenCount(m.usage.inputTokens)} / 出 {formatTokenCount(m.usage.outputTokens)} · {m.usage.calls} 次调用 · 约 {formatCost(cost, currency)}）
                        </span>
                      </div>
                    )
                  })()}
                  <div className="flex items-center gap-2 pt-0.5 text-[11px] text-slate-500 flex-wrap">
                    {m.intentMode && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-medium">
                        {m.intentMode === 'qa' ? '纯问答' : m.intentMode === 'readonly' ? '只读分析' : '工程执行'}
                      </span>
                    )}
                    {(m.intentMode === 'qa' || m.intentMode === 'readonly') && onSwitchToCodingMode && (
                      <button
                        type="button"
                        onClick={onSwitchToCodingMode}
                        title="以工程执行模式重新处理该请求（可分析并修改代码）"
                        className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[10.5px] font-medium"
                      >
                        转为工程执行
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopyMessage(m.id, m.content || m.error || '')}
                      className="px-1.5 py-0.5 rounded hover:bg-slate-100 hover:text-slate-700 inline-flex items-center gap-1 transition"
                    >
                      {copiedMsgId === m.id ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                      <span>{copiedMsgId === m.id ? '已复制' : '复制'}</span>
                    </button>
                    {onForkFromMessage && (
                      <button
                        type="button"
                        onClick={() => onForkFromMessage(m.id)}
                        className="px-1.5 py-0.5 rounded hover:bg-slate-100 hover:text-slate-700 inline-flex items-center gap-1 transition"
                      >
                        <GitFork size={11} />
                        <span>分支到新聊天</span>
                      </button>
                    )}
                  </div>
                </div>
              )
            })}

            {running && (
              <div className="space-y-2.5 fade-up">
                <TraceBlock traces={liveTraces} live />
                {runningCmd && runningCmd.running && (
                  <div className="rounded-xl border border-slate-200 bg-slate-950 text-slate-100 overflow-hidden fade-up">
                    <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800 bg-slate-900/90 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0 font-mono">
                        <Terminal size={12} className="text-emerald-400 shrink-0" />
                        <span className="truncate text-slate-200">$ {runningCmd.command}</span>
                      </div>
                      {runningCmd.runId && onKillCommand && (
                        <button
                          type="button"
                          onClick={() => onKillCommand(runningCmd.runId!)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10.5px] font-medium shrink-0"
                        >
                          <Square size={10} /> 停止命令
                        </button>
                      )}
                    </div>
                    <pre className="p-2.5 max-h-44 overflow-y-auto font-mono text-[11px] leading-relaxed text-slate-300 whitespace-pre-wrap break-all">
                      {runningCmd.output || '正在等待命令输出…'}
                    </pre>
                  </div>
                )}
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
                {thread.pendingAlignment.todos && thread.pendingAlignment.todos.length > 0 && (
                  <div className="rounded-lg border border-blue-200/70 bg-white px-3 py-2 space-y-1.5">
                    <div className="text-[11px] font-semibold text-blue-800">拟定执行 To-Do 清单（可勾选调整）：</div>
                    <div className="space-y-1">
                      {thread.pendingAlignment.todos.map((td) => {
                        const isChecked = checkedTodoIds[td.id] ?? td.checked
                        return (
                          <label key={td.id} className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() =>
                                setCheckedTodoIds((prev) => ({ ...prev, [td.id]: !isChecked }))
                              }
                              className="mt-0.5 rounded border-slate-300 text-slate-900"
                            />
                            <span className={isChecked ? '' : 'line-through text-slate-400'}>{td.text}</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}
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
                      const todos = thread.pendingAlignment?.todos ?? []
                      const selectedTodos = todos
                        .filter((td) => checkedTodoIds[td.id] ?? td.checked)
                        .map((td) => td.text)
                      const todoNote = selectedTodos.length > 0 ? `\n确认执行 To-Do：\n${selectedTodos.map((t, idx) => `${idx + 1}. ${t}`).join('\n')}` : ''
                      const txt = `${alignCustom.trim()}${todoNote}`.trim()
                      setAlignCustom('')
                      onResolveAlignment(txt, true)
                    }}
                    className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition"
                  >
                    <Check size={12} /> 确认 To-Do，开始动手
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
                    className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] transition"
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
                    className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] transition"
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
                        <Tooltip key={i} content={t.note}>
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700">
                            {t.colloquial ? <span className="text-slate-400 line-through mr-1">{t.colloquial}</span> : null}
                            <b className="text-blue-700">{t.technical}</b>
                          </span>
                        </Tooltip>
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
                      className="h-7 px-3 rounded-md bg-[#4268E8] text-white text-[11px] font-medium hover:bg-[#3557D0] transition"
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

          {thread.files.length > 0 && (() => {
            const totals = thread.files.reduce(
              (acc, f) => {
                const s = countDiffStats(f)
                return { add: acc.add + s.add, del: acc.del + s.del }
              },
              { add: 0, del: 0 },
            )
            return (
              <div className="mb-1.5 rounded-lg border border-slate-200 bg-[#FBFBFC] overflow-hidden fade-up">
                <div className="h-8 px-2.5 flex items-center justify-between gap-2 bg-white">
                  <button
                    type="button"
                    onClick={() => setChangedOpen((v) => !v)}
                    className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-700 min-w-0"
                  >
                    {changedOpen ? <ChevronDown size={12} className="text-slate-400 shrink-0" /> : <ChevronRight size={12} className="text-slate-400 shrink-0" />}
                    <FileDiff size={12} className="text-blue-600 shrink-0" />
                    <span className="font-semibold text-slate-800">Changed</span>
                    <span className="font-mono text-[11px] text-slate-500">{thread.files.length} 文件</span>
                    <span className="font-mono text-[11px] text-emerald-600">+{totals.add}</span>
                    <span className="font-mono text-[11px] text-rose-600">-{totals.del}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap ${
                        thread.applied
                          ? thread.verified
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-blue-50 text-blue-700'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {thread.applied ? (thread.verified ? '已验证' : '已写入') : '待 Review'}
                    </span>
                    {concurrentConflicts.length > 0 && !thread.applied && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 whitespace-nowrap">
                        <AlertTriangle size={10} /> 并发重叠
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => (inspectorOpen ? onToggleInspector() : (onOpenReview ?? onToggleInspector)())}
                    className={`h-6 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition ${
                      inspectorOpen
                        ? 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        : 'bg-[#4268E8] text-white hover:bg-[#3557D0]'
                    }`}
                  >
                    <span>{inspectorOpen ? '收起' : 'Review →'}</span>
                  </button>
                </div>
                {changedOpen && (
                  <div className="max-h-28 overflow-y-auto divide-y divide-slate-100 border-t border-slate-100">
                    {thread.files.map((f) => {
                      const { add, del } = countDiffStats(f)
                      const conflict = concurrentConflicts.find((c) => c.file === f.file)
                      return (
                        <button
                          key={f.file}
                          type="button"
                          onClick={onOpenReview ?? onToggleInspector}
                          className="w-full px-3 py-1 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition text-[11px]"
                        >
                          <span className="font-mono text-slate-700 truncate min-w-0 flex-1">{f.file}</span>
                          <span className="flex items-center gap-2 shrink-0 font-mono">
                            {conflict && (
                              <Tooltip content={`另一对话「${conflict.threadTitle}」也在修改此文件`}>
                                <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1 rounded">
                                  冲突预警
                                </span>
                              </Tooltip>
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
            )
          })()}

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
                      className="h-7 px-2.5 rounded-md bg-[#4268E8] text-white hover:bg-[#3557D0] transition"
                    >
                      携带摘要开新对话 →
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <div
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes('Files')) {
                e.preventDefault()
                setDragOver(true)
              }
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              setDragOver(false)
              if (e.dataTransfer?.files?.length) {
                e.preventDefault()
                appendImageFiles(e.dataTransfer.files)
              }
            }}
            className={`rounded-2xl border bg-white shadow-[0_4px_20px_-4px_rgba(15,23,42,0.08),0_1px_3px_rgba(15,23,42,0.04)] transition-all ${
              dragOver
                ? 'border-blue-500 ring-2 ring-blue-100'
                : 'border-slate-200/90 focus-within:border-slate-400 focus-within:shadow-[0_8px_28px_-6px_rgba(37,99,235,0.14),0_0_0_3px_rgba(37,99,235,0.07)]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) appendImageFiles(e.target.files)
                e.target.value = ''
              }}
            />
            {repoFiles.includes('src-tauri/tauri.conf.json') && thread.writeMode === 'auto' && (
              <div className="px-3.5 py-1.5 bg-blue-50/70 border-b border-blue-100 text-[11px] text-blue-800 flex items-center justify-between gap-2">
                <span className="truncate">
                  正在以「自动写入」修改工作台自身源码：若触发页面重载，断点续传会自动接续任务（推荐用「审阅后写入」在 Worktree 无刷新验证）。
                </span>
              </div>
            )}
            {(activeSkill || mentionedFiles.length > 0 || thread.alignFirst || thread.multiAgent || thread.worktreeIsolated || thread.worktreePath) && (
              <div className="px-3.5 pt-2 flex flex-wrap gap-1.5">
                {activeSkill && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800">
                    <Zap size={10} /> /{activeSkill.name}
                    <button type="button" onClick={() => setSelectedSkillId('')} className="hover:text-rose-600"><X size={10} /></button>
                  </span>
                )}
                {thread.alignFirst && onToggleAlignFirst && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[11px] text-blue-700">
                    <Compass size={10} /> 先对齐
                    <button type="button" onClick={onToggleAlignFirst} className="hover:text-rose-600"><X size={10} /></button>
                  </span>
                )}
                {thread.multiAgent && onToggleMultiAgent && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[11px] text-blue-700">
                    <Users size={10} /> 多 Agent 加速
                    <button type="button" onClick={onToggleMultiAgent} className="hover:text-rose-600"><X size={10} /></button>
                  </span>
                )}
                {(thread.worktreeIsolated || thread.worktreePath) && onToggleWorktreeIsolated && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] ${
                      thread.messages.length === 0 && !thread.worktreePath
                        ? 'bg-slate-100 border-slate-200 text-slate-600'
                        : 'bg-blue-50 border-blue-200 text-blue-700'
                    }`}
                  >
                    <Shield size={10} /> Worktree 隔离
                    <button type="button" onClick={onToggleWorktreeIsolated} className="hover:text-rose-600"><X size={10} /></button>
                  </span>
                )}
                {mentionedFiles.map((f) => (
                  <span key={f} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-mono text-slate-700">
                    @{f}
                    <button type="button" onClick={() => setMentionedFiles((p) => p.filter((x) => x !== f))} className="hover:text-rose-600"><X size={10} /></button>
                  </span>
                ))}
              </div>
            )}

            {attachedImages.length > 0 && (
              <div className="px-3.5 pt-2 flex flex-wrap gap-2">
                {attachedImages.map((im) => (
                  <div key={im.id} className="relative group w-14 h-14 rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
                    <button type="button" onClick={() => setPreviewImg(im)} className="w-full h-full">
                      <img src={im.dataUrl} alt={im.name} className="w-full h-full object-cover" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAttachedImages((prev) => prev.filter((x) => x.id !== im.id))}
                      aria-label="移除图片"
                      className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-900/80 text-white grid place-items-center opacity-0 group-hover:opacity-100 transition"
                    >
                      <X size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              ref={textareaRef}
              rows={2}
              value={input}
              onChange={(e) => handleTextChange(e.target.value)}
              onPaste={(e) => {
                const items = e.clipboardData?.items
                if (!items) return
                const imgFiles: File[] = []
                for (const it of items) {
                  if (it.type.startsWith('image/')) {
                    const f = it.getAsFile()
                    if (f) imgFiles.push(f)
                  }
                }
                if (imgFiles.length > 0) {
                  e.preventDefault()
                  appendImageFiles(imgFiles)
                }
              }}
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
                  ? '输入需求或报错（@ 引用文件，/ 唤起技能，Ctrl+V 贴图）...'
                  : '请先接入本地项目文件夹...'
              }
              className="w-full min-h-[60px] px-3.5 pt-3 pb-2 bg-transparent outline-none text-[13px] leading-relaxed resize-none placeholder:text-slate-400"
            />

            <div className="px-3 pb-2.5 flex items-end justify-between gap-2 relative">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                <div className="relative">
                  <Tooltip content="引用文件 / 技能 / 术语润色 / 协作模式" side="top">
                    <button
                      type="button"
                      disabled={!repo}
                      onClick={(e) => { e.stopPropagation(); setToolsMenuOpen((v) => !v) }}
                      aria-label="工具与模式菜单"
                      className="w-7 h-7 rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 grid place-items-center transition disabled:opacity-40"
                    >
                      <Plus size={14} />
                    </button>
                  </Tooltip>

                  {toolsMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute left-0 bottom-9 z-40 w-52 rounded-xl border border-slate-200 bg-white shadow-xl p-1 text-xs text-slate-700 fade-up"
                    >
                      <button
                        type="button"
                        onClick={() => { setPicker('at'); setPickerQuery(''); setToolsMenuOpen(false) }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
                      >
                        <AtSign size={12} className="text-slate-500" />
                        <span className="flex-1">引用项目文件</span>
                        <kbd className="text-[10px] text-slate-400">@</kbd>
                      </button>
                      <button
                        type="button"
                        disabled={enabledSkills.length === 0}
                        onClick={() => { setPicker('slash'); setPickerQuery(''); setToolsMenuOpen(false) }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left disabled:opacity-40"
                      >
                        <Slash size={12} className="text-slate-500" />
                        <span className="flex-1">套用技能模板</span>
                        <kbd className="text-[10px] text-slate-400">/</kbd>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setToolsMenuOpen(false); fileInputRef.current?.click() }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
                      >
                        <ImagePlus size={12} className="text-slate-500" />
                        <span className="flex-1">上传图片 / 粘贴截图</span>
                        <kbd className="text-[10px] text-slate-400">⌘V</kbd>
                      </button>
                      <button
                        type="button"
                        disabled={!modelReady || !input.trim() || enhancing}
                        onClick={() => { setToolsMenuOpen(false); void runEnhance() }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left disabled:opacity-40"
                      >
                        {enhancing ? <Loader2 size={12} className="animate-spin text-blue-600" /> : <Wand2 size={12} className="text-blue-600" />}
                        <span>专业术语润色</span>
                      </button>
                      <div className="my-1 border-t border-slate-100" />
                      {onToggleAlignFirst && (
                        <button
                          type="button"
                          onClick={() => { onToggleAlignFirst(); setToolsMenuOpen(false) }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
                        >
                          <span className="inline-flex items-center gap-2"><Compass size={12} /> 先对齐再动手</span>
                          {thread.alignFirst && <Check size={12} className="text-blue-600" />}
                        </button>
                      )}
                      {onToggleMultiAgent && (
                        <button
                          type="button"
                          onClick={() => { onToggleMultiAgent(); setToolsMenuOpen(false) }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
                        >
                          <span className="inline-flex items-center gap-2"><Users size={12} /> 多 Agent 加速</span>
                          {thread.multiAgent && <Check size={12} className="text-blue-600" />}
                        </button>
                      )}
                      {repo?.hasGit && repo?.hasCommits && onToggleWorktreeIsolated && (
                        <button
                          type="button"
                          onClick={() => { onToggleWorktreeIsolated(); setToolsMenuOpen(false) }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-left"
                        >
                          <span className="inline-flex items-center gap-2"><Shield size={12} /> Worktree 隔离</span>
                          {(thread.worktreeIsolated || thread.worktreePath) && <Check size={12} className="text-blue-600" />}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <Tooltip content="点击切换写入模式：审阅后写入 / 自动写入" side="top">
                  <button
                    type="button"
                    onClick={() => onChangeWriteMode(thread.writeMode === 'patch' ? 'auto' : 'patch')}
                    className={`h-7 px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition ${
                      thread.writeMode === 'auto'
                        ? 'border-blue-200 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {thread.writeMode === 'auto' ? <Zap size={12} className="shrink-0" /> : <ShieldCheck size={13} className="text-slate-500 shrink-0" />}
                    <span>{thread.writeMode === 'auto' ? '自动写入' : '审阅写入'}</span>
                  </button>
                </Tooltip>

                <div className="relative min-w-0 max-w-full">
                  <Tooltip content="切换主力模型与推理强度" side="top">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setModelMenuOpen((v) => !v)
                      }}
                      className={`hidden sm:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[12px] font-medium max-w-[144px] transition ${
                        modelReady
                          ? 'border-slate-200 bg-[#FBFBFC] text-slate-700 hover:bg-slate-100'
                          : 'border-amber-300 bg-amber-50 text-amber-800'
                      }`}
                    >
                      <Cpu size={11} className="shrink-0" />
                      <span className="font-mono truncate">{modelReady ? route.model : '配置模型'}</span>
                      {modelReady && (
                        <span className="text-[9.5px] px-1 rounded bg-slate-200/70 text-slate-600 shrink-0">
                          {route.strength === 'low' ? '低' : route.strength === 'high' ? '高' : route.strength === 'max' ? '极高' : '中'}
                        </span>
                      )}
                    </button>
                  </Tooltip>

                  {modelMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute bottom-9 left-0 z-40 w-72 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden text-xs fade-up"
                    >
                      <div className="px-3 py-2 border-b border-slate-100 bg-slate-50/70 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                          <span>推理强度</span>
                          <span className="font-normal text-[10px] text-slate-400">作用于主力编码阶段</span>
                        </div>
                        <div className="grid grid-cols-4 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5">
                          {([
                            { v: 'low', l: '低' },
                            { v: 'medium', l: '中' },
                            { v: 'high', l: '高' },
                            { v: 'max', l: '极高' },
                          ] as const).map((s) => (
                            <button
                              key={s.v}
                              type="button"
                              onClick={() => onChangeCodingRoute?.({ strength: s.v })}
                              className={`h-6 rounded-md text-[11px] transition ${
                                route.strength === s.v
                                  ? 'bg-white text-slate-900 font-semibold shadow-2xs'
                                  : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              {s.l}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="px-2.5 py-2 border-b border-slate-100">
                        <input
                          type="text"
                          value={modelSearch}
                          onChange={(e) => setModelSearch(e.target.value)}
                          placeholder="筛选已启用模型..."
                          className="w-full h-7 px-2 rounded-md border border-slate-200 bg-[#FBFBFC] text-[11px] outline-none focus:border-slate-400"
                        />
                      </div>

                      <div className="max-h-52 overflow-y-auto p-1.5 space-y-2">
                        {(() => {
                          const enabled = settings.providers.filter((p) => p.enabled && p.models.length > 0)
                          const q = modelSearch.trim().toLowerCase()
                          if (enabled.length === 0) {
                            return (
                              <div className="py-4 text-center text-[11px] text-slate-400">
                                尚未配置可用模型，请前往设置中心添加
                              </div>
                            )
                          }
                          return enabled.map((p) => {
                            const matched = p.models.filter((m) => !q || m.toLowerCase().includes(q) || p.name.toLowerCase().includes(q))
                            if (matched.length === 0) return null
                            return (
                              <div key={p.id} className="space-y-0.5">
                                <div className="px-2 py-0.5 text-[10px] font-semibold text-slate-400 uppercase tracking-wide">
                                  {p.name}
                                </div>
                                {matched.map((m) => {
                                  const active = route.providerId === p.id && route.model === m
                                  return (
                                    <button
                                      key={`${p.id}:${m}`}
                                      type="button"
                                      onClick={() => {
                                        onChangeCodingRoute?.({ providerId: p.id, model: m })
                                        setModelMenuOpen(false)
                                      }}
                                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left font-mono text-[11px] transition ${
                                        active ? 'bg-[#EEF2FF] text-[#4268E8] font-medium' : 'text-slate-700 hover:bg-slate-100'
                                      }`}
                                    >
                                      <span className="truncate">{m}</span>
                                      {active && <Check size={12} className="shrink-0" />}
                                    </button>
                                  )
                                })}
                              </div>
                            )
                          })
                        })()}
                      </div>

                      <div className="border-t border-slate-100 p-1.5 bg-slate-50/50">
                        <button
                          type="button"
                          onClick={() => {
                            setModelMenuOpen(false)
                            onOpenSettings()
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-600 hover:bg-slate-200/60 hover:text-slate-900 text-left flex items-center justify-between"
                        >
                          <span>管理供应商与 API Key</span>
                          <span>→</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <Tooltip content={`上下文用量 ${formatTokenCount(ctxStats.totalTokens)} / ${formatTokenCount(ctxStats.maxTokens)} (${ctxStats.percent}%) · 点击查看详情或压缩`} side="top">
                  <button
                    type="button"
                    onClick={() => setCtxMenuOpen((v) => !v)}
                    aria-label="上下文用量"
                    className="w-7 h-7 rounded-full border border-slate-200 bg-white hover:bg-slate-50 grid place-items-center shrink-0 transition"
                  >
                  <svg width="16" height="16" viewBox="0 0 20 20" className="-rotate-90">
                    <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2.4" className="text-slate-200" />
                    <circle
                      cx="10"
                      cy="10"
                      r="7"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeDasharray={44}
                      strokeDashoffset={44 - (44 * Math.min(100, Math.max(4, ctxStats.percent))) / 100}
                      strokeLinecap="round"
                      className={ctxStats.percent >= 72 ? 'text-amber-500' : 'text-blue-600'}
                    />
                  </svg>
                  </button>
                </Tooltip>
              </div>

              <div className="flex items-center gap-2 shrink-0 ml-auto">
                {!running && (input.trim() || mentionedFiles.length > 0) && (() => {
                  const estIn = ctxStats.totalTokens + (thread.multiAgent ? 1800 : 0)
                  const { cost, currency } = computeUsageCost({ inputTokens: estIn, outputTokens: 800 }, route.model, prov)
                  return (
                    <Tooltip content={`发前预估：本轮约输入 ${formatTokenCount(estIn)} tokens${thread.multiAgent ? '（含多 Agent 勘察）' : ''}，预估单步参考 ${formatCost(cost, currency)}`} side="top">
                      <span className="hidden sm:inline-flex items-center gap-1 text-[10.5px] font-mono text-slate-400 whitespace-nowrap">
                        <Coins size={10} className="text-amber-500" />
                        <span>预估 ~{formatTokenCount(estIn)}</span>
                      </span>
                    </Tooltip>
                  )
                })()}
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
                    disabled={!repo || !modelReady || (!input.trim() && attachedImages.length === 0)}
                    onClick={submit}
                    className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] shadow-xs inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed transition"
                  >
                    <ArrowUp size={13} /> 发送
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      {previewImg && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4" onMouseDown={() => setPreviewImg(null)}>
          <div className="relative max-w-[90vw] max-h-[85vh]" onMouseDown={(e) => e.stopPropagation()}>
            <img src={previewImg.dataUrl} alt={previewImg.name} className="max-w-full max-h-[82vh] rounded-xl shadow-2xl" />
            <button
              type="button"
              onClick={() => setPreviewImg(null)}
              className="absolute -top-3 -right-3 w-7 h-7 rounded-full bg-white text-slate-800 shadow-lg grid place-items-center"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}
    </main>
  )
}
