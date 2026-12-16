import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BranchPopover } from './BranchPopover'
import { Tooltip } from './ui/Tooltip'
import { StarArkLogo } from './ui/StarArkLogo'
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
  Settings,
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
import { formatShortcutLabel } from '../utils/shortcuts'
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
    badgeCls: 'bg-rose-50 text-rose-600',
  },
  {
    label: '梳理项目结构',
    prompt: '扫描当前仓库文件结构，告诉我核心模块入口和主要数据流是怎么设计的。',
    icon: FolderTree,
    badgeCls: 'bg-blue-50 text-[#4268E8]',
  },
  {
    label: '开发一个新功能',
    prompt: '我想新增一个功能：',
    icon: Rocket,
    badgeCls: 'bg-emerald-50 text-emerald-600',
  },
  {
    label: 'Code Review 改动',
    prompt: '请检查当前 git diff 或核心组件中是否存在空值边界、并发或性能隐患。',
    icon: GitPullRequest,
    badgeCls: 'bg-amber-50 text-amber-600',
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
  const [approvalMenuOpen, setApprovalMenuOpen] = useState(false)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [modelSearch, setModelSearch] = useState('')
  const modelListRef = useRef<HTMLDivElement>(null)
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
    setBrowserOccluded('chat-popover', titleMenuOpen || toolsMenuOpen || approvalMenuOpen || modelMenuOpen || ctxMenuOpen)
    return () => setBrowserOccluded('chat-popover', false)
  }, [titleMenuOpen, toolsMenuOpen, approvalMenuOpen, modelMenuOpen, ctxMenuOpen])

  useEffect(() => {
    if (!titleMenuOpen && !toolsMenuOpen && !approvalMenuOpen && !modelMenuOpen) return
    const close = () => {
      setTitleMenuOpen(false)
      setToolsMenuOpen(false)
      setApprovalMenuOpen(false)
      setModelMenuOpen(false)
    }
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [titleMenuOpen, toolsMenuOpen, approvalMenuOpen, modelMenuOpen])

  useEffect(() => {
    if (!modelMenuOpen) return
    const id = window.requestAnimationFrame(() => {
      const activeEl = modelListRef.current?.querySelector<HTMLElement>('[data-active-model="true"]')
      activeEl?.scrollIntoView({ block: 'center' })
    })
    return () => window.cancelAnimationFrame(id)
  }, [modelMenuOpen])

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

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [activeTurnId, setActiveTurnId] = useState<string>('')
  const [hoveredTurn, setHoveredTurn] = useState<{ id: string; top: number; left: number } | null>(null)

  const turnItems = useMemo(() => {
    const list: { id: string; index: number; userText: string; assistantText: string; time: string }[] = []
    for (let i = 0; i < thread.messages.length; i++) {
      const m = thread.messages[i]
      if (m.role !== 'user') continue
      const next = thread.messages[i + 1]
      const imgNote = m.images?.length ? ` (${m.images.length} image attachment${m.images.length > 1 ? 's' : ''})` : ''
      const userText = `${(m.content || '').trim()}${imgNote}`.trim() || '（空消息）'
      const rawAssistant = next?.role === 'assistant' ? (next.content || next.error || '') : ''
      const assistantText = rawAssistant
        .replace(/```[\s\S]*?```/g, ' [代码] ')
        .replace(/[#>*_`]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
      list.push({
        id: m.id,
        index: list.length + 1,
        userText,
        assistantText,
        time: m.time || '',
      })
    }
    return list
  }, [thread.messages])

  useEffect(() => {
    setHoveredTurn(null)
    if (turnItems.length === 0) {
      setActiveTurnId('')
      return
    }
    setActiveTurnId((prev) => (prev && turnItems.some((t) => t.id === prev) ? prev : turnItems[turnItems.length - 1].id))
  }, [thread.id, turnItems])

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container || turnItems.length === 0) return
    let rafId: number | null = null
    const syncActiveTurn = () => {
      rafId = null
      const { scrollTop, clientHeight, scrollHeight } = container
      if (scrollTop + clientHeight >= scrollHeight - 24) {
        setActiveTurnId(turnItems[turnItems.length - 1].id)
        return
      }
      const containerTop = container.getBoundingClientRect().top
      const threshold = containerTop + clientHeight * 0.42
      let current = turnItems[0].id
      for (const item of turnItems) {
        const el = container.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(item.id)}"]`)
        if (el && el.getBoundingClientRect().top <= threshold) {
          current = item.id
        }
      }
      setActiveTurnId(current)
    }
    const onScroll = () => {
      if (rafId === null) rafId = window.requestAnimationFrame(syncActiveTurn)
    }
    syncActiveTurn()
    container.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      container.removeEventListener('scroll', onScroll)
    }
  }, [turnItems])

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

  const submit = async () => {
    const trimmed = input.trim()
    if ((!trimmed && attachedImages.length === 0) || running || enhancing || !repo || !modelReady) return
    let finalText = trimmed
    if (settings.autoEnhancePrompt && trimmed.length >= 4 && !termPreview) {
      setEnhancing(true)
      try {
        const res = await enhancePromptWithTerminology(trimmed, settings)
        if (res.ok && res.enhanced?.trim()) {
          finalText = res.enhanced.trim()
        }
      } catch {
        // 润色异常时回退原文发送
      } finally {
        setEnhancing(false)
      }
    }
    onSend({
      text: finalText || '请分析我附加的图片并给出修改建议。',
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
    <main className="flex-1 min-w-0 overflow-hidden flex flex-col bg-white">
      <div className="h-12 shrink-0 px-3 sm:px-3.5 bg-white flex items-center justify-between gap-2">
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
        <div className="flex items-center gap-2 shrink-0">
          {thread.usageTotal && (thread.usageTotal.inputTokens > 0 || thread.usageTotal.outputTokens > 0) && (() => {
            const totalTok = thread.usageTotal.inputTokens + thread.usageTotal.outputTokens
            const { cost, currency } = computeUsageCost(thread.usageTotal, route.model, prov)
            return (
              <Tooltip
                content={`输入 ${thread.usageTotal.inputTokens} / 输出 ${thread.usageTotal.outputTokens}（${thread.usageTotal.calls} 次调用${thread.usageTotal.estimated ? '，含局部估算' : ''}）`}
              >
                <span className={`${inspectorOpen ? 'hidden 2xl:inline-flex' : 'hidden md:inline-flex'} items-center gap-1 h-6 px-2.5 rounded-full bg-slate-100/80 text-[10.5px] font-mono text-slate-500 whitespace-nowrap shrink-0`}>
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
                className="h-7 px-2.5 rounded-lg border border-amber-200/90 bg-amber-50/90 text-[11px] font-medium text-amber-800 hover:bg-amber-100 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
              >
                <RotateCcw size={11} />
                <span>还原快照</span>
              </button>
            </Tooltip>
          )}
          {!inspectorOpen && (
            <div className="inline-flex items-center h-7 p-0.5 rounded-lg border border-slate-200/90 bg-[#F6F7F9]">
              {onOpenFiles && (
                <Tooltip content="打开右侧项目文件树（查看 / 搜索 / 引用 / 编辑）">
                  <button
                    type="button"
                    onClick={onOpenFiles}
                    aria-label="打开文件树"
                    className="h-6 px-2 rounded-md text-[11px] font-medium text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-sm inline-flex items-center gap-1 whitespace-nowrap transition-all"
                  >
                    <FolderTree size={12} className="text-slate-500" />
                    <span className="hidden md:inline">Files</span>
                  </button>
                </Tooltip>
              )}
              {onOpenBrowser && (
                <Tooltip content="打开右侧内置 Browser 预览窗格">
                  <button
                    type="button"
                    onClick={onOpenBrowser}
                    aria-label="打开 Browser 预览"
                    className="h-6 px-2 rounded-md text-[11px] font-medium text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-sm inline-flex items-center gap-1 whitespace-nowrap transition-all"
                  >
                    <Globe size={12} className="text-slate-500" />
                    <span className="hidden md:inline">Browser</span>
                  </button>
                </Tooltip>
              )}
              <Tooltip content="打开右侧变更审查台" side="bottom">
                <button
                  type="button"
                  onClick={onOpenReview ?? onToggleInspector}
                  aria-label="打开变更审查台"
                  className="h-6 px-2 sm:px-2.5 rounded-md text-[11px] font-medium text-slate-700 hover:bg-white hover:text-slate-950 hover:shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap transition-all"
                >
                  <PanelRightOpen size={12} className="text-slate-500" />
                  <span className="hidden sm:inline">Review</span>
                  {thread.files.length > 0 && (
                    <span className="px-1.5 py-px rounded-full bg-[#EEF2FF] text-[#4268E8] text-[10px] font-mono font-semibold leading-none">
                      {thread.files.length}
                    </span>
                  )}
                </button>
              </Tooltip>
            </div>
          )}
        </div>
      </div>

      <div className="relative flex-1 min-h-0 flex flex-col">
        {repo && turnItems.length > 0 && (
          <nav
            aria-label="对话轮次导航"
            className="absolute left-2 top-1/2 -translate-y-1/2 z-20 hidden sm:flex flex-col items-center gap-0.5 max-h-[60%] overflow-y-auto py-1"
          >
            {turnItems.map((turn) => {
              const isActive = turn.id === activeTurnId
              const isHovered = hoveredTurn?.id === turn.id
              return (
                <button
                  key={turn.id}
                  type="button"
                  aria-label={`跳转到第 ${turn.index} 轮对话`}
                  onMouseEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    const top = Math.max(56, Math.min(rect.top - 16, window.innerHeight - 150))
                    setHoveredTurn({ id: turn.id, top, left: rect.right + 10 })
                  }}
                  onMouseLeave={() => setHoveredTurn((prev) => (prev?.id === turn.id ? null : prev))}
                  onClick={() => {
                    setActiveTurnId(turn.id)
                    const el = scrollContainerRef.current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(turn.id)}"]`)
                    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }}
                  className="w-4 h-3.5 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <span
                    className={`rounded-full transition-all ${
                      isActive
                        ? 'w-2 h-2 bg-slate-900'
                        : isHovered
                          ? 'w-2 h-2 bg-slate-500'
                          : 'w-1.5 h-1.5 bg-slate-300'
                    }`}
                  />
                </button>
              )
            })}
          </nav>
        )}

        {hoveredTurn &&
          (() => {
            const turn = turnItems.find((t) => t.id === hoveredTurn.id)
            if (!turn) return null
            return createPortal(
              <div
                style={{ top: hoveredTurn.top, left: hoveredTurn.left }}
                className="fixed z-50 w-72 max-w-[calc(100vw-48px)] rounded-xl border border-slate-200/90 bg-white/95 backdrop-blur-md shadow-xl p-3 pointer-events-none fade-up"
              >
                <div className="text-[12px] font-semibold text-slate-900 line-clamp-2 leading-snug">
                  {turn.userText}
                </div>
                {turn.assistantText && (
                  <div className="text-[11px] text-slate-500 line-clamp-2 leading-relaxed mt-1">
                    {turn.assistantText}
                  </div>
                )}
                <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10.5px] font-mono text-slate-400">
                  <span>{turn.index} of {turnItems.length}</span>
                  {turn.time && <span>{turn.time}</span>}
                </div>
              </div>,
              document.body,
            )
          })()}

        <div
          ref={scrollContainerRef}
          className={`flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-5 py-4 sm:py-6 ${repo && turnItems.length > 0 ? 'sm:pl-8' : ''}`}
        >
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
              <StarArkLogo size={44} className="mx-auto shadow-sm" />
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
                    <span className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 mt-0.5 ${st.badgeCls}`}>
                      <StIcon size={17} />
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
                    <div className="text-[13px] text-slate-900 whitespace-pre-wrap break-words leading-relaxed">{m.content}</div>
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
                    <div className="text-[13.5px] text-slate-800 space-y-1 min-w-0 break-words">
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
                      <div className="text-[10.5px] font-mono text-slate-400 flex items-start gap-1.5 pt-0.5 min-w-0">
                        <Coins size={11} className="text-amber-500 shrink-0 mt-0.5" />
                        <span className="flex-1 min-w-0 break-words">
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
      </div>

      <div className="shrink-0 px-3 sm:px-5 pb-3 sm:pb-4 pt-1 bg-white">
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
            {repoFiles.includes('src-tauri/tauri.conf.json') && (thread.writeMode === 'auto' || thread.writeMode === 'smart') && !(thread.worktreeIsolated || thread.worktreePath) && (
              <div className="px-3.5 py-1.5 bg-amber-50/75 border-b border-amber-100/90 text-[11px] text-amber-800/90 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0 truncate">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                  <span className="truncate">正在直改工作台源码：若触发热重载，断点续传会自动接续任务</span>
                </span>
                <button
                  type="button"
                  onClick={() => onChangeWriteMode('patch')}
                  className="shrink-0 text-[10.5px] font-medium text-amber-900 hover:underline whitespace-nowrap"
                >
                  切回请求批准
                </button>
              </div>
            )}
            {(activeSkill || mentionedFiles.length > 0 || thread.alignFirst || thread.multiAgent || thread.worktreeIsolated || thread.worktreePath) && (
              <div className="px-3.5 pt-2.5 flex flex-wrap items-center gap-1.5">
                {activeSkill && (
                  <span className="inline-flex items-center gap-1.5 h-6 pl-2.5 pr-1.5 rounded-full bg-emerald-50/90 border border-emerald-200/80 text-[11px] font-medium text-emerald-700">
                    <Zap size={10} className="shrink-0" />
                    <span>/{activeSkill.name}</span>
                    <button type="button" onClick={() => setSelectedSkillId('')} className="w-3.5 h-3.5 rounded-full hover:bg-emerald-200/60 hover:text-rose-600 grid place-items-center transition-colors"><X size={9.5} /></button>
                  </span>
                )}
                {thread.alignFirst && onToggleAlignFirst && (
                  <span className="inline-flex items-center gap-1.5 h-6 pl-2.5 pr-1.5 rounded-full bg-[#EEF2FF]/80 border border-[#C7D2FE]/80 text-[11px] font-medium text-[#4268E8]">
                    <Compass size={10} className="shrink-0" />
                    <span>先对齐</span>
                    <button type="button" onClick={onToggleAlignFirst} className="w-3.5 h-3.5 rounded-full hover:bg-blue-200/60 hover:text-rose-600 grid place-items-center transition-colors"><X size={9.5} /></button>
                  </span>
                )}
                {thread.multiAgent && onToggleMultiAgent && (
                  <span className="inline-flex items-center gap-1.5 h-6 pl-2.5 pr-1.5 rounded-full bg-[#EEF2FF]/80 border border-[#C7D2FE]/80 text-[11px] font-medium text-[#4268E8]">
                    <Users size={10} className="shrink-0" />
                    <span>多 Agent 加速</span>
                    <button type="button" onClick={onToggleMultiAgent} className="w-3.5 h-3.5 rounded-full hover:bg-blue-200/60 hover:text-rose-600 grid place-items-center transition-colors"><X size={9.5} /></button>
                  </span>
                )}
                {(thread.worktreeIsolated || thread.worktreePath) && onToggleWorktreeIsolated && (
                  <span
                    className={`inline-flex items-center gap-1.5 h-6 pl-2.5 pr-1.5 rounded-full border text-[11px] font-medium ${
                      thread.messages.length === 0 && !thread.worktreePath
                        ? 'bg-slate-100/90 border-slate-200/80 text-slate-600'
                        : 'bg-[#EEF2FF]/80 border-[#C7D2FE]/80 text-[#4268E8]'
                    }`}
                  >
                    <Shield size={10} className="shrink-0" />
                    <span>Worktree 隔离</span>
                    <button type="button" onClick={onToggleWorktreeIsolated} aria-label="关闭 Worktree 隔离" className="w-3.5 h-3.5 rounded-full hover:bg-slate-200/70 hover:text-rose-600 grid place-items-center transition-colors"><X size={9.5} /></button>
                  </span>
                )}
                {mentionedFiles.map((f) => (
                  <span key={f} className="inline-flex items-center gap-1.5 h-6 pl-2.5 pr-1.5 rounded-full bg-slate-100/90 border border-slate-200/70 text-[11px] font-mono text-slate-700">
                    <span>@{f}</span>
                    <button type="button" onClick={() => setMentionedFiles((p) => p.filter((x) => x !== f))} aria-label={`移除文件 ${f}`} className="w-3.5 h-3.5 rounded-full hover:bg-slate-200/80 hover:text-rose-600 grid place-items-center transition-colors"><X size={9.5} /></button>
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
                      className="w-7 h-7 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 grid place-items-center transition disabled:opacity-40"
                    >
                      <Plus size={15} />
                    </button>
                  </Tooltip>

                  {toolsMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute left-0 bottom-9 z-40 w-60 rounded-2xl border border-slate-200/80 bg-white shadow-[0_12px_36px_-8px_rgba(15,23,42,0.14)] p-1.5 text-[12.5px] text-slate-700 fade-up"
                    >
                      <button
                        type="button"
                        onClick={() => { setPicker('at'); setPickerQuery(''); setToolsMenuOpen(false) }}
                        className="group w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl font-medium hover:bg-slate-50 hover:text-slate-900 text-left transition-colors"
                      >
                        <AtSign size={14} className="text-slate-400 group-hover:text-slate-600 transition-colors shrink-0" />
                        <span className="flex-1">引用项目文件</span>
                        <kbd className="px-1.5 py-0.5 rounded bg-slate-100/80 border border-slate-200/70 text-[10px] font-mono text-slate-400">@</kbd>
                      </button>
                      <button
                        type="button"
                        disabled={enabledSkills.length === 0}
                        onClick={() => { setPicker('slash'); setPickerQuery(''); setToolsMenuOpen(false) }}
                        className="group w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl font-medium hover:bg-slate-50 hover:text-slate-900 text-left transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
                      >
                        <Slash size={14} className="text-slate-400 group-hover:text-slate-600 transition-colors shrink-0" />
                        <span className="flex-1">套用技能模板</span>
                        <kbd className="px-1.5 py-0.5 rounded bg-slate-100/80 border border-slate-200/70 text-[10px] font-mono text-slate-400">/</kbd>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setToolsMenuOpen(false); fileInputRef.current?.click() }}
                        className="group w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl font-medium hover:bg-slate-50 hover:text-slate-900 text-left transition-colors"
                      >
                        <ImagePlus size={14} className="text-slate-400 group-hover:text-slate-600 transition-colors shrink-0" />
                        <span className="flex-1">上传图片 / 粘贴截图</span>
                        <kbd className="px-1.5 py-0.5 rounded bg-slate-100/80 border border-slate-200/70 text-[10px] font-mono text-slate-400">{formatShortcutLabel('Mod+V')}</kbd>
                      </button>
                      <button
                        type="button"
                        disabled={!modelReady || !input.trim() || enhancing}
                        onClick={() => { setToolsMenuOpen(false); void runEnhance() }}
                        className="group w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl font-medium hover:bg-slate-50 hover:text-slate-900 text-left transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
                      >
                        {enhancing ? <Loader2 size={14} className="animate-spin text-[#4268E8] shrink-0" /> : <Wand2 size={14} className="text-slate-400 group-hover:text-[#4268E8] transition-colors shrink-0" />}
                        <span>专业术语润色</span>
                      </button>
                      <div className="my-1.5 mx-2 border-t border-slate-100" />
                      {onToggleAlignFirst && (
                        <button
                          type="button"
                          onClick={() => { onToggleAlignFirst(); setToolsMenuOpen(false) }}
                          className="group w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl font-medium hover:bg-slate-50 hover:text-slate-900 text-left transition-colors"
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <Compass size={14} className={`shrink-0 transition-colors ${thread.alignFirst ? 'text-[#4268E8]' : 'text-slate-400 group-hover:text-slate-600'}`} />
                            <span className={thread.alignFirst ? 'text-slate-900' : ''}>先对齐再动手</span>
                          </span>
                          {thread.alignFirst && <Check size={14} className="text-[#4268E8] shrink-0" />}
                        </button>
                      )}
                      {onToggleMultiAgent && (
                        <button
                          type="button"
                          onClick={() => { onToggleMultiAgent(); setToolsMenuOpen(false) }}
                          className="group w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl font-medium hover:bg-slate-50 hover:text-slate-900 text-left transition-colors"
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <Users size={14} className={`shrink-0 transition-colors ${thread.multiAgent ? 'text-[#4268E8]' : 'text-slate-400 group-hover:text-slate-600'}`} />
                            <span className={thread.multiAgent ? 'text-slate-900' : ''}>多 Agent 加速</span>
                          </span>
                          {thread.multiAgent && <Check size={14} className="text-[#4268E8] shrink-0" />}
                        </button>
                      )}
                      {repo?.hasGit && repo?.hasCommits && onToggleWorktreeIsolated && (
                        <button
                          type="button"
                          onClick={() => { onToggleWorktreeIsolated(); setToolsMenuOpen(false) }}
                          className="group w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl font-medium hover:bg-slate-50 hover:text-slate-900 text-left transition-colors"
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <Shield size={14} className={`shrink-0 transition-colors ${thread.worktreeIsolated || thread.worktreePath ? 'text-[#4268E8]' : 'text-slate-400 group-hover:text-slate-600'}`} />
                            <span className={thread.worktreeIsolated || thread.worktreePath ? 'text-slate-900' : ''}>Worktree 隔离</span>
                          </span>
                          {(thread.worktreeIsolated || thread.worktreePath) && <Check size={14} className="text-[#4268E8] shrink-0" />}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="relative">
                  <Tooltip
                    content={`操作权限：${
                      thread.writeMode === 'auto'
                        ? '完全访问权限'
                        : thread.writeMode === 'smart'
                          ? '帮我批准'
                          : '请求批准'
                    }（点击切换）`}
                    side="top"
                  >
                    <button
                      type="button"
                      aria-label="切换 Agent 操作审批权限"
                      onClick={(e) => {
                        e.stopPropagation()
                        setApprovalMenuOpen((v) => !v)
                        setModelMenuOpen(false)
                        setToolsMenuOpen(false)
                      }}
                      className={`w-7 h-7 rounded-lg grid place-items-center transition ${
                        thread.writeMode === 'auto'
                          ? 'text-[#9A4B16] hover:bg-amber-50'
                          : thread.writeMode === 'smart'
                            ? 'text-[#4268E8] hover:bg-blue-50'
                            : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      {thread.writeMode === 'auto' ? (
                        <Zap size={14} />
                      ) : thread.writeMode === 'smart' ? (
                        <Sparkles size={14} />
                      ) : (
                        <ShieldCheck size={15} />
                      )}
                    </button>
                  </Tooltip>

                  {approvalMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute bottom-9 left-0 z-40 w-[348px] max-w-[calc(100vw-32px)] rounded-2xl border border-slate-200/80 bg-white shadow-[0_12px_36px_-8px_rgba(15,23,42,0.14)] overflow-hidden fade-up"
                    >
                      <div className="px-4 pt-3 pb-1.5 flex items-center justify-between gap-2">
                        <span className="text-[12px] font-normal text-slate-400">应如何批准 Agent 操作？</span>
                        <button
                          type="button"
                          onClick={() => {
                            setApprovalMenuOpen(false)
                            onOpenSettings()
                          }}
                          className="text-[11.5px] text-slate-400 hover:text-slate-700 underline underline-offset-2 transition-colors"
                        >
                          了解更多
                        </button>
                      </div>
                      <div className="px-1.5 pb-2 space-y-0.5">
                        {([
                          {
                            mode: 'patch' as const,
                            title: '请求批准',
                            desc: '编辑代码与执行风险操作时始终询问',
                            danger: false,
                          },
                          {
                            mode: 'smart' as const,
                            title: '帮我批准',
                            desc: '常规修改自动落盘，仅对风险操作请求批准',
                            danger: false,
                          },
                          {
                            mode: 'auto' as const,
                            title: '完全访问权限',
                            desc: '自动写入并直接执行命令（保留快照可回滚）',
                            danger: true,
                          },
                        ]).map((opt) => {
                          const selected = thread.writeMode === opt.mode
                          return (
                            <button
                              key={opt.mode}
                              type="button"
                              onClick={() => {
                                onChangeWriteMode(opt.mode)
                                setApprovalMenuOpen(false)
                              }}
                              className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-3 transition-colors ${
                                opt.danger ? 'hover:bg-amber-50/60' : 'hover:bg-slate-50'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className={`text-[13px] font-medium leading-tight ${opt.danger ? 'text-[#9A4B16]' : 'text-slate-900'}`}>
                                  {opt.title}
                                </div>
                                <div className={`text-[11.5px] mt-0.5 truncate ${opt.danger ? 'text-[#9A4B16]/85' : 'text-slate-400'}`}>
                                  {opt.desc}
                                </div>
                              </div>
                              {selected && (
                                <Check
                                  size={14}
                                  strokeWidth={2}
                                  className={`shrink-0 ${opt.danger ? 'text-[#9A4B16]' : 'text-slate-700'}`}
                                />
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>

              </div>

              <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                <Tooltip content={`上下文用量 ${formatTokenCount(ctxStats.totalTokens)} / ${formatTokenCount(ctxStats.maxTokens)} (${ctxStats.percent}%) · 点击查看详情或压缩`} side="top">
                  <button
                    type="button"
                    onClick={() => setCtxMenuOpen((v) => !v)}
                    aria-label="上下文用量"
                    className="w-7 h-7 rounded-lg hover:bg-slate-100 grid place-items-center shrink-0 transition"
                  >
                    <span
                      className="w-4 h-4 rounded-full grid place-items-center"
                      style={{
                        background: `conic-gradient(${ctxStats.percent >= 72 ? '#f59e0b' : '#2563eb'} ${Math.min(100, Math.max(4, ctxStats.percent)) * 3.6}deg, #e2e8f0 0deg)`,
                      }}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-white" />
                    </span>
                  </button>
                </Tooltip>

                <div className="relative min-w-0 max-w-full">
                  <Tooltip content="切换主力模型与推理强度" side="top">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setModelMenuOpen((v) => !v)
                        setApprovalMenuOpen(false)
                        setToolsMenuOpen(false)
                      }}
                      className={`hidden sm:inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[12px] font-medium max-w-[168px] transition ${
                        modelReady
                          ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                          : 'text-amber-700 hover:bg-amber-50'
                      }`}
                    >
                      <span className="font-mono truncate uppercase">{modelReady ? route.model : '配置模型'}</span>
                      {modelReady && (
                        <span className="text-[10.5px] text-slate-400 shrink-0">
                          · {route.strength === 'low' ? '低' : route.strength === 'high' ? '高' : route.strength === 'max' ? '极高' : '中'}
                        </span>
                      )}
                      <ChevronDown size={11} className="text-slate-400 shrink-0" />
                    </button>
                  </Tooltip>

                  {modelMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute bottom-9 right-0 z-40 w-72 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden text-xs fade-up"
                    >
                      <div className="px-3 py-2.5 border-b border-slate-100 bg-slate-50/70 space-y-2">
                        {(() => {
                          const steps = [
                            { v: 'low', l: '低', barColor: '#38BDF8' },
                            { v: 'medium', l: '中', barColor: '#0088FF' },
                            { v: 'high', l: '高', barColor: '#6366F1' },
                            { v: 'max', l: '极高', barColor: '#7C3AED' },
                          ] as const
                          const activeIdx = Math.max(0, steps.findIndex((s) => s.v === (route.strength || 'medium')))
                          const activeStep = steps[activeIdx] ?? steps[1]
                          const activeLabel = activeStep.l
                          const pct = activeIdx / (steps.length - 1)
                          const posExpr = `calc(14px + (100% - 28px) * ${pct})`
                          const pickFromClientX = (el: HTMLDivElement, clientX: number) => {
                            const rect = el.getBoundingClientRect()
                            const usable = Math.max(1, rect.width - 28)
                            const ratio = Math.max(0, Math.min(1, (clientX - rect.left - 14) / usable))
                            const idx = Math.round(ratio * (steps.length - 1))
                            const next = steps[idx]
                            if (next && next.v !== route.strength) {
                              onChangeCodingRoute?.({ strength: next.v })
                            }
                          }
                          return (
                            <>
                              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                                <span>推理强度 · {activeLabel}</span>
                                <span className="font-normal text-[10px] text-slate-400">作用于主力编码阶段</span>
                              </div>
                              <div
                                role="slider"
                                tabIndex={0}
                                aria-label="推理强度"
                                aria-valuemin={0}
                                aria-valuemax={steps.length - 1}
                                aria-valuenow={activeIdx}
                                aria-valuetext={activeLabel}
                                onKeyDown={(e) => {
                                  if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                                    e.preventDefault()
                                    const next = steps[Math.max(0, activeIdx - 1)]
                                    if (next) onChangeCodingRoute?.({ strength: next.v })
                                  } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                                    e.preventDefault()
                                    const next = steps[Math.min(steps.length - 1, activeIdx + 1)]
                                    if (next) onChangeCodingRoute?.({ strength: next.v })
                                  }
                                }}
                                onPointerDown={(e) => {
                                  e.preventDefault()
                                  const el = e.currentTarget
                                  el.setPointerCapture(e.pointerId)
                                  pickFromClientX(el, e.clientX)
                                }}
                                onPointerMove={(e) => {
                                  if (e.buttons !== 1) return
                                  pickFromClientX(e.currentTarget, e.clientX)
                                }}
                                className="relative h-7 w-full rounded-full bg-slate-200/90 cursor-pointer select-none touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#0088FF]/40"
                              >
                                <div
                                  style={{
                                    width: activeIdx === steps.length - 1 ? '100%' : posExpr,
                                    backgroundColor: activeStep.barColor,
                                  }}
                                  className={`absolute inset-y-0 left-0 transition-[width,background-color] duration-200 ease-out ${
                                    activeIdx === steps.length - 1 ? 'rounded-full' : 'rounded-l-full'
                                  }`}
                                />
                                {steps.map((s, idx) => {
                                  const dotExpr = `calc(14px + (100% - 28px) * ${idx / (steps.length - 1)})`
                                  return (
                                    <span
                                      key={s.v}
                                      style={{ left: dotExpr }}
                                      className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full pointer-events-none transition-colors ${
                                        idx < activeIdx
                                          ? 'bg-white/45'
                                          : idx > activeIdx
                                            ? 'bg-slate-400/75'
                                            : 'opacity-0'
                                      }`}
                                    />
                                  )
                                })}
                                <div
                                  style={{ left: posExpr }}
                                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white border border-slate-200/80 shadow-[0_2px_6px_rgba(15,23,42,0.16)] pointer-events-none transition-[left] duration-150 ease-out"
                                />
                              </div>
                            </>
                          )
                        })()}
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

                      <div ref={modelListRef} className="max-h-52 overflow-y-auto p-1.5 space-y-2">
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
                                      data-active-model={active ? 'true' : undefined}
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

                      <div className="border-t border-slate-100 p-1.5 bg-[#F8FAFC]">
                        <button
                          type="button"
                          onClick={() => {
                            setModelMenuOpen(false)
                            onOpenSettings()
                          }}
                          className="group w-full px-2.5 py-2 rounded-lg text-[11.5px] font-medium text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-sm border border-transparent hover:border-slate-200/80 text-left flex items-center justify-between transition-all"
                        >
                          <span className="flex items-center gap-2">
                            <Settings size={12} className="text-slate-400 group-hover:text-[#4268E8] transition-colors shrink-0" />
                            <span>管理供应商与 API Key</span>
                          </span>
                          <ChevronRight size={13} className="text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all shrink-0" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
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
                    aria-label="停止生成"
                    className="w-8 h-8 rounded-full bg-rose-600 text-white hover:bg-rose-700 grid place-items-center shrink-0 transition"
                  >
                    <Square size={11} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label={enhancing ? '自动润色中' : '发送'}
                    disabled={!repo || !modelReady || enhancing || (!input.trim() && attachedImages.length === 0)}
                    onClick={() => void submit()}
                    className="w-8 h-8 rounded-full bg-[#4268E8] text-white hover:bg-[#3557D0] shadow-xs grid place-items-center shrink-0 disabled:opacity-40 disabled:cursor-not-allowed transition"
                  >
                    {enhancing ? <Loader2 size={14} className="animate-spin" /> : <ArrowUp size={15} strokeWidth={2.25} />}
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
