import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  FileCode2,
  Folder,
  FolderOpen,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  RefreshCw,
  Replace,
  Save,
  Search,
  X,
} from 'lucide-react'
import { readRepoFiles, scanProjectFiles, searchProjectText, writeRepoFile, type SearchHit } from '../utils/desktopApi'
import { Tooltip } from './ui/Tooltip'

interface Props {
  repoPath: string
  ideName: string
  onMentionFile?: (file: string) => void
  onOpenIde?: (file: string, line: number) => void
  onOpenFilesChange?: (hasOpen: boolean) => void
}

interface TreeNode {
  name: string
  path: string
  isDir: boolean
  children: TreeNode[]
}

interface OpenFileTab {
  file: string
  content: string
  draft: string
  loading?: boolean
}

function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', isDir: true, children: [] }
  for (const rel of paths) {
    const parts = rel.split('/').filter(Boolean)
    let cur = root
    let acc = ''
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      acc = acc ? `${acc}/${part}` : part
      const isDir = i < parts.length - 1
      let child = cur.children.find((c) => c.name === part && c.isDir === isDir)
      if (!child) {
        child = { name: part, path: acc, isDir, children: [] }
        cur.children.push(child)
      }
      cur = child
    }
  }
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1))
    nodes.forEach((n) => n.isDir && sortNodes(n.children))
  }
  sortNodes(root.children)
  return root.children
}

export default function FileTreeTab({ repoPath, ideName, onMentionFile, onOpenIde, onOpenFilesChange }: Props) {
  const [files, setFiles] = useState<string[]>([])
  const [loadingList, setLoadingList] = useState(false)
  const [query, setQuery] = useState('')
  const [textHits, setTextHits] = useState<SearchHit[] | null>(null)
  const [searchingText, setSearchingText] = useState(false)
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({})
  const [treeCollapsed, setTreeCollapsed] = useState(false)

  const [openTabs, setOpenTabs] = useState<OpenFileTab[]>([])
  const [activeFile, setActiveFile] = useState<string>('')
  const [editing, setEditing] = useState(false)
  const [mdPreview, setMdPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveNotice, setSaveNotice] = useState('')

  // In-file find & replace
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [replaceQuery, setReplaceQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [matchIdx, setMatchIdx] = useState(0)
  const findInputRef = useRef<HTMLInputElement>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const preRef = useRef<HTMLPreElement>(null)

  const currentTab = openTabs.find((t) => t.file === activeFile) ?? null

  useEffect(() => {
    onOpenFilesChange?.(openTabs.length > 0)
  }, [openTabs.length])

  useEffect(() => {
    const onCustomFind = () => {
      if (openTabs.length > 0) {
        setFindOpen(true)
        setTimeout(() => findInputRef.current?.focus(), 0)
      }
    }
    const onOpenFileEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ file?: string; preview?: boolean }>).detail
      if (!detail?.file) return
      void openFile(detail.file)
      if (detail.preview && /\.(md|mdx)$/i.test(detail.file)) {
        setEditing(false)
        setMdPreview(true)
      }
    }
    window.addEventListener('starark:find-in-files', onCustomFind)
    window.addEventListener('starark:open-file', onOpenFileEvent)
    return () => {
      window.removeEventListener('starark:find-in-files', onCustomFind)
      window.removeEventListener('starark:open-file', onOpenFileEvent)
    }
  }, [openTabs.length, repoPath])

  const loadFiles = async () => {
    if (!repoPath) return
    setLoadingList(true)
    try {
      const res = await scanProjectFiles(repoPath)
      if (res.ok) {
        setFiles(res.files)
        const nextExp: Record<string, boolean> = {}
        for (const f of res.files) {
          const top = f.split('/')[0]
          if (top && f.includes('/')) nextExp[top] = true
        }
        setExpandedDirs((prev) => ({ ...nextExp, ...prev }))
      }
    } finally {
      setLoadingList(false)
    }
  }

  useEffect(() => {
    setOpenTabs([])
    setActiveFile('')
    setEditing(false)
    setTextHits(null)
    setFindOpen(false)
    void loadFiles()
  }, [repoPath])

  const openFile = async (rel: string) => {
    setActiveFile(rel)
    setSaveNotice('')
    const existing = openTabs.find((t) => t.file === rel)
    if (existing) return

    setOpenTabs((prev) => [...prev, { file: rel, content: '', draft: '', loading: true }].slice(-6))
    const items = await readRepoFiles(repoPath, [rel])
    const found = items.find((i) => i.file === rel) ?? items[0]
    const text = found ? found.content : ''
    setOpenTabs((prev) =>
      prev.map((t) => (t.file === rel ? { ...t, content: text, draft: text, loading: false } : t)),
    )
  }

  const closeTab = (rel: string) => {
    setOpenTabs((prev) => {
      const idx = prev.findIndex((t) => t.file === rel)
      const rest = prev.filter((t) => t.file !== rel)
      if (activeFile === rel) {
        const nextTab = rest[Math.min(idx, rest.length - 1)]
        setActiveFile(nextTab ? nextTab.file : '')
        setEditing(false)
      }
      if (rest.length === 0) setFindOpen(false)
      return rest
    })
  }

  const updateCurrentDraft = (val: string) => {
    setOpenTabs((prev) => prev.map((t) => (t.file === activeFile ? { ...t, draft: val } : t)))
  }

  const runFullTextSearch = async () => {
    const q = query.trim()
    if (!q || !repoPath) return
    setSearchingText(true)
    try {
      const hits = await searchProjectText(repoPath, [q])
      setTextHits(hits)
    } finally {
      setSearchingText(false)
    }
  }

  const saveEdit = async () => {
    if (!currentTab || saving) return
    setSaving(true)
    try {
      const res = await writeRepoFile(repoPath, currentTab.file, currentTab.draft)
      if (res.ok) {
        setOpenTabs((prev) =>
          prev.map((t) => (t.file === currentTab.file ? { ...t, content: currentTab.draft } : t)),
        )
        setEditing(false)
        setSaveNotice('已保存')
        window.setTimeout(() => setSaveNotice(''), 1800)
      } else {
        setSaveNotice(res.message)
      }
    } finally {
      setSaving(false)
    }
  }

  // Compute in-file search match positions
  const activeText = currentTab ? (editing ? currentTab.draft : currentTab.content) : ''
  const matchPositions = useMemo(() => {
    if (!findOpen || !findQuery || !activeText) return [] as { start: number; end: number; line: number }[]
    const hay = caseSensitive ? activeText : activeText.toLowerCase()
    const needle = caseSensitive ? findQuery : findQuery.toLowerCase()
    const out: { start: number; end: number; line: number }[] = []
    let pos = 0
    while (out.length < 500) {
      const idx = hay.indexOf(needle, pos)
      if (idx < 0) break
      const line = activeText.slice(0, idx).split('\n').length
      out.push({ start: idx, end: idx + needle.length, line })
      pos = idx + Math.max(1, needle.length)
    }
    return out
  }, [findOpen, findQuery, activeText, caseSensitive])

  useEffect(() => {
    setMatchIdx(0)
  }, [findQuery, activeFile, caseSensitive])

  const jumpToMatch = (nextIdx: number) => {
    if (matchPositions.length === 0) return
    const wrapped = (nextIdx + matchPositions.length) % matchPositions.length
    setMatchIdx(wrapped)
    const m = matchPositions[wrapped]
    if (editing && editorRef.current) {
      editorRef.current.focus()
      editorRef.current.setSelectionRange(m.start, m.end)
    } else if (preRef.current) {
      const lineH = 18.5
      preRef.current.scrollTop = Math.max(0, (m.line - 4) * lineH)
    }
  }

  const handleReplaceOne = () => {
    if (!currentTab || matchPositions.length === 0) return
    if (!editing) setEditing(true)
    const m = matchPositions[matchIdx % matchPositions.length]
    const base = editing ? currentTab.draft : currentTab.content
    const next = base.slice(0, m.start) + replaceQuery + base.slice(m.end)
    updateCurrentDraft(next)
  }

  const handleReplaceAll = () => {
    if (!currentTab || !findQuery || matchPositions.length === 0) return
    if (!editing) setEditing(true)
    const base = editing ? currentTab.draft : currentTab.content
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(escaped, caseSensitive ? 'g' : 'gi')
    updateCurrentDraft(base.replace(re, replaceQuery))
  }

  const filteredPaths = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return files
    return files.filter((f) => f.toLowerCase().includes(q))
  }, [files, query])

  const treeNodes = useMemo(() => buildFileTree(filteredPaths), [filteredPaths])

  const renderNode = (node: TreeNode, depth = 0) => {
    if (node.isDir) {
      const isOpen = query.trim() ? true : Boolean(expandedDirs[node.path])
      return (
        <div key={node.path}>
          <button
            type="button"
            data-dir-path={node.path}
            onClick={() => setExpandedDirs((p) => ({ ...p, [node.path]: !isOpen }))}
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            className="w-full h-6 py-0.5 pr-2 flex items-center gap-1.5 text-[12.5px] leading-none text-slate-700 hover:bg-slate-100 rounded text-left"
          >
            {isOpen ? <ChevronDown size={13} className="text-slate-400 shrink-0" /> : <ChevronRight size={13} className="text-slate-400 shrink-0" />}
            {isOpen ? <FolderOpen size={14} className="text-amber-500 shrink-0" /> : <Folder size={14} className="text-amber-500 shrink-0" />}
            <span className="font-mono truncate">{node.name}</span>
          </button>
          {isOpen && node.children.map((ch) => renderNode(ch, depth + 1))}
        </div>
      )
    }

    const active = activeFile === node.path
    return (
      <button
        key={node.path}
        type="button"
        data-file-path={node.path}
        onClick={() => void openFile(node.path)}
        style={{ paddingLeft: `${20 + depth * 12}px` }}
        className={`w-full h-6 py-0.5 pr-2 flex items-center gap-1.5 text-[12.5px] leading-none rounded text-left transition ${
          active ? 'bg-blue-50 text-blue-700 font-medium' : 'text-slate-600 hover:bg-slate-100'
        }`}
      >
        <FileCode2 size={14} className="text-slate-400 shrink-0" />
        <span className="font-mono truncate">{node.name}</span>
      </button>
    )
  }

  const hasOpen = openTabs.length > 0
  const isMdFile = Boolean(currentTab && /\.(md|mdx)$/i.test(currentTab.file))

  return (
    <div data-files-panel="true" tabIndex={-1} className="flex-1 min-h-0 flex flex-col sm:flex-row bg-white outline-none">
      {/* Left: Directory Tree */}
      {(!hasOpen || !treeCollapsed) && (
        <div className={`${hasOpen ? 'h-48 sm:h-auto sm:w-[216px] shrink-0 border-b sm:border-b-0 sm:border-r border-slate-100' : 'flex-1'} min-h-0 flex flex-col`}>
          <div className="px-2.5 py-2 border-b border-slate-100 flex items-center gap-1.5">
            <div className="flex-1 flex items-center gap-1.5 h-7 px-2 rounded-md border border-slate-200 bg-[#FBFBFC] focus-within:border-slate-400 min-w-0">
              <Search size={12} className="text-slate-400 shrink-0" />
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  if (!e.target.value.trim()) setTextHits(null)
                }}
                onKeyDown={(e) => e.key === 'Enter' && void runFullTextSearch()}
                placeholder="筛选或回车搜内容..."
                className="flex-1 min-w-0 bg-transparent outline-none text-[11px] placeholder:text-slate-400"
              />
              {query && (
                <button type="button" onClick={() => { setQuery(''); setTextHits(null) }} className="text-slate-400 hover:text-slate-700">
                  <X size={11} />
                </button>
              )}
            </div>
            <Tooltip content="全文检索代码内容">
              <button
                type="button"
                aria-label="全文检索代码内容"
                onClick={() => void runFullTextSearch()}
                disabled={!query.trim() || searchingText}
                className="h-7 w-7 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 grid place-items-center shrink-0 disabled:opacity-40 transition-colors"
              >
                {searchingText ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
              </button>
            </Tooltip>
            <Tooltip content="刷新文件树">
              <button
                type="button"
                onClick={() => void loadFiles()}
                aria-label="刷新文件树"
                className="h-7 w-7 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-slate-800 grid place-items-center shrink-0"
              >
                <RefreshCw size={11} className={loadingList ? 'animate-spin' : ''} />
              </button>
            </Tooltip>
          </div>

          {textHits !== null ? (
            <div className="flex-1 overflow-y-auto bg-[#FBFBFC] px-2 py-1.5 space-y-0.5">
              <div className="px-1 flex items-center justify-between text-[10.5px] text-slate-500">
                <span>全文匹配 ({textHits.length})</span>
                <button type="button" onClick={() => setTextHits(null)} className="text-blue-600 hover:underline">返回目录</button>
              </div>
              {textHits.length === 0 ? (
                <div className="px-2 py-2 text-[11px] text-slate-400">未搜到匹配文本</div>
              ) : (
                textHits.map((h, i) => (
                  <button
                    key={`${h.file}-${h.line}-${i}`}
                    type="button"
                    data-file-path={h.file}
                    onClick={() => void openFile(h.file)}
                    className="w-full text-left px-2 py-1 rounded hover:bg-slate-100 text-[11px]"
                  >
                    <div className="font-mono text-blue-700 truncate">{h.file}:{h.line}</div>
                    <div className="font-mono text-slate-500 truncate">{h.text}</div>
                  </button>
                ))
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto px-1.5 py-1.5">
              {treeNodes.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">
                  {loadingList ? '正在扫描项目文件...' : '未找到匹配文件'}
                </div>
              ) : (
                treeNodes.map((n) => renderNode(n))
              )}
            </div>
          )}
        </div>
      )}

      {/* Right: Opened File Tabs + Code Preview / Editor + Find & Replace */}
      {hasOpen && currentTab && (
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* Open File Tabs Bar */}
          <div className="h-8 shrink-0 border-b border-slate-100 bg-[#F7F8FA] px-1.5 flex items-center gap-1 overflow-x-auto">
            <Tooltip content={treeCollapsed ? '展开左侧目录树' : '收起左侧目录树'}>
              <button
                type="button"
                onClick={() => setTreeCollapsed((v) => !v)}
                aria-label={treeCollapsed ? '展开左侧目录树' : '收起左侧目录树'}
                className="p-1 rounded hover:bg-slate-200/70 text-slate-500 shrink-0"
              >
                {treeCollapsed ? <PanelLeftOpen size={13} /> : <PanelLeftClose size={13} />}
              </button>
            </Tooltip>

            {openTabs.map((t) => {
              const active = t.file === currentTab.file
              const dirty = t.draft !== t.content
              const base = t.file.split('/').pop() || t.file
              return (
                <div
                  key={t.file}
                  className={`group flex items-center gap-1 h-6 pl-2 pr-1 rounded-md text-[11px] font-mono shrink-0 border transition ${
                    active
                      ? 'bg-white border-slate-200 text-slate-900 font-semibold shadow-sm'
                      : 'border-transparent text-slate-500 hover:bg-slate-200/50'
                  }`}
                >
                  <Tooltip content={t.file}>
                    <button type="button" onClick={() => setActiveFile(t.file)} className="truncate max-w-[120px]">
                      {base}
                    </button>
                  </Tooltip>
                  {dirty && (
                    <Tooltip content="未保存修改">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                    </Tooltip>
                  )}
                  <Tooltip content="关闭文件">
                    <button
                      type="button"
                      onClick={() => closeTab(t.file)}
                      aria-label={`关闭 ${base}`}
                      className="p-0.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    >
                      <X size={11} />
                    </button>
                  </Tooltip>
                </div>
              )
            })}
          </div>

          {/* File Action Toolbar */}
          <div className="px-2.5 py-1.5 border-b border-slate-100 bg-[#FBFBFC] flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-mono text-slate-600 truncate min-w-[72px] flex-1" title={currentTab.file}>
              {currentTab.file}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {saveNotice && (
                <span className="text-[10.5px] text-emerald-600 inline-flex items-center gap-0.5 mr-0.5">
                  <Check size={10} /> {saveNotice}
                </span>
              )}
              <Tooltip content="文件内查找与替换" shortcut="Ctrl+F">
                <button
                  type="button"
                  onClick={() => {
                    setFindOpen((v) => !v)
                    setTimeout(() => findInputRef.current?.focus(), 0)
                  }}
                  aria-label="文件内查找与替换"
                  className={`h-6 w-6 rounded border text-[10.5px] grid place-items-center ${
                    findOpen ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Search size={11} />
                </button>
              </Tooltip>
              {onMentionFile && (
                <Tooltip content="引用该文件到对话输入框">
                  <button
                    type="button"
                    onClick={() => onMentionFile(currentTab.file)}
                    aria-label="引用该文件到对话输入框"
                    className="h-6 w-6 rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900 grid place-items-center"
                  >
                    <AtSign size={11} />
                  </button>
                </Tooltip>
              )}
              {isMdFile && !editing && (
                <Tooltip content={mdPreview ? '切回 Markdown 源码' : '渲染 Markdown 预览'}>
                  <button
                    type="button"
                    onClick={() => setMdPreview((v) => !v)}
                    className={`h-6 px-1.5 rounded border text-[10.5px] inline-flex items-center gap-0.5 whitespace-nowrap ${
                      mdPreview ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Eye size={10} /> {mdPreview ? '源码' : '预览'}
                  </button>
                </Tooltip>
              )}
              {editing ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false)
                      updateCurrentDraft(currentTab.content)
                    }}
                    className="h-6 px-1.5 rounded border border-slate-200 bg-white text-[10.5px] text-slate-500 whitespace-nowrap"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void saveEdit()}
                    className="h-6 px-2 rounded bg-[#4268E8] hover:bg-[#3557D0] text-white text-[10.5px] inline-flex items-center gap-1 whitespace-nowrap transition"
                  >
                    {saving ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />}
                    保存
                  </button>
                </>
              ) : (
                <Tooltip content="编辑文件内容">
                  <button
                    type="button"
                    onClick={() => {
                      setMdPreview(false)
                      setEditing(true)
                    }}
                    className="h-6 px-1.5 rounded border border-slate-200 bg-white text-[10.5px] text-slate-600 hover:text-slate-900 inline-flex items-center gap-0.5 whitespace-nowrap"
                  >
                    <Pencil size={10} /> 编辑
                  </button>
                </Tooltip>
              )}
              {onOpenIde && (
                <Tooltip content={`在 ${ideName} 中打开`}>
                  <button
                    type="button"
                    onClick={() => onOpenIde(currentTab.file, 1)}
                    aria-label={`在 ${ideName} 中打开`}
                    className="h-6 w-6 rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900 grid place-items-center"
                  >
                    <Code2 size={11} />
                  </button>
                </Tooltip>
              )}
            </div>
          </div>

          {/* In-file Find & Replace Bar */}
          {findOpen && (
            <div className="px-2.5 py-1.5 border-b border-slate-100 bg-white space-y-1.5 text-[11px]">
              <div className="flex items-center gap-1.5">
                <input
                  ref={findInputRef}
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') jumpToMatch(e.shiftKey ? matchIdx - 1 : matchIdx + 1)
                    if (e.key === 'Escape') setFindOpen(false)
                  }}
                  placeholder="在当前文件中查找..."
                  className="flex-1 min-w-0 h-6 px-2 rounded border border-slate-200 bg-[#FBFBFC] font-mono outline-none focus:border-slate-400"
                />
                <Tooltip content="区分大小写">
                  <button
                    type="button"
                    onClick={() => setCaseSensitive((v) => !v)}
                    className={`h-6 px-1.5 rounded border font-mono text-[10px] ${
                      caseSensitive ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-500'
                    }`}
                  >
                    Aa
                  </button>
                </Tooltip>
                <span className="text-[10px] font-mono text-slate-400 min-w-[38px] text-center">
                  {matchPositions.length > 0 ? `${matchIdx + 1}/${matchPositions.length}` : '0/0'}
                </span>
                <button type="button" onClick={() => jumpToMatch(matchIdx - 1)} aria-label="上一个匹配" className="p-1 rounded hover:bg-slate-100 text-slate-500">
                  <ArrowUp size={11} />
                </button>
                <button type="button" onClick={() => jumpToMatch(matchIdx + 1)} aria-label="下一个匹配" className="p-1 rounded hover:bg-slate-100 text-slate-500">
                  <ArrowDown size={11} />
                </button>
                <button type="button" onClick={() => setFindOpen(false)} aria-label="关闭查找" className="p-1 rounded hover:bg-slate-100 text-slate-400">
                  <X size={11} />
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  value={replaceQuery}
                  onChange={(e) => setReplaceQuery(e.target.value)}
                  placeholder="替换为..."
                  className="flex-1 min-w-0 h-6 px-2 rounded border border-slate-200 bg-[#FBFBFC] font-mono outline-none focus:border-slate-400"
                />
                <button
                  type="button"
                  disabled={matchPositions.length === 0}
                  onClick={handleReplaceOne}
                  className="h-6 px-2 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <Replace size={10} /> 替换
                </button>
                <button
                  type="button"
                  disabled={matchPositions.length === 0}
                  onClick={handleReplaceAll}
                  className="h-6 px-2 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  全部替换
                </button>
              </div>
            </div>
          )}

          {currentTab.loading ? (
            <div className="flex-1 grid place-items-center text-xs text-slate-400">读取文件内容中...</div>
          ) : editing ? (
            <textarea
              ref={editorRef}
              value={currentTab.draft}
              onChange={(e) => updateCurrentDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault()
                  void saveEdit()
                }
              }}
              spellCheck={false}
              className="flex-1 w-full p-3 font-mono text-[11.5px] leading-relaxed bg-white text-slate-800 outline-none resize-none"
            />
          ) : isMdFile && mdPreview ? (
            <div className="flex-1 overflow-auto p-4 bg-white text-[12.5px] leading-relaxed text-slate-700 space-y-2.5">
              {renderSimpleMarkdown(currentTab.content)}
            </div>
          ) : (
            <pre ref={preRef} tabIndex={0} className="flex-1 overflow-auto p-3 font-mono text-[11.5px] leading-[18.5px] text-slate-700 bg-white whitespace-pre outline-none">
              {currentTab.content}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

function renderInlineMd(text: string): (string | JSX.Element)[] {
  const parts: (string | JSX.Element)[] = []
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g
  let last = 0
  let match: RegExpExecArray | null
  let idx = 0
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    const token = match[0]
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={`c-${idx++}`} className="px-1 py-0.5 rounded bg-slate-100 border border-slate-200/70 font-mono text-[11px] text-slate-800">
          {token.slice(1, -1)}
        </code>,
      )
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={`b-${idx++}`} className="font-semibold text-slate-900">{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(<em key={`i-${idx++}`} className="italic">{token.slice(1, -1)}</em>)
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      if (m) {
        parts.push(
          <a key={`a-${idx++}`} href={m[2]} target="_blank" rel="noreferrer" className="text-blue-600 underline hover:text-blue-800">
            {m[1]}
          </a>,
        )
      } else {
        parts.push(token)
      }
    }
    last = re.lastIndex
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

function renderSimpleMarkdown(md: string) {
  const lines = md.split(/\r?\n/)
  const blocks: JSX.Element[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i += 1
      }
      blocks.push(
        <pre key={`code-${i}`} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-800 overflow-x-auto">
          {codeLines.join('\n')}
        </pre>,
      )
      i += 1
      continue
    }
    if (/^###\s+/.test(line)) {
      blocks.push(<h3 key={`h3-${i}`} className="text-[13.5px] font-semibold text-slate-900 pt-1">{renderInlineMd(line.replace(/^###\s+/, ''))}</h3>)
    } else if (/^##\s+/.test(line)) {
      blocks.push(<h2 key={`h2-${i}`} className="text-[15px] font-semibold text-slate-900 border-b border-slate-100 pb-1 pt-2">{renderInlineMd(line.replace(/^##\s+/, ''))}</h2>)
    } else if (/^#\s+/.test(line)) {
      blocks.push(<h1 key={`h1-${i}`} className="text-[17px] font-bold text-slate-950 border-b border-slate-200 pb-1.5">{renderInlineMd(line.replace(/^#\s+/, ''))}</h1>)
    } else if (/^>\s?/.test(line)) {
      blocks.push(<blockquote key={`bq-${i}`} className="border-l-2 border-slate-300 pl-3 text-slate-600 italic">{renderInlineMd(line.replace(/^>\s?/, ''))}</blockquote>)
    } else if (/^[-*+]\s+/.test(line.trim())) {
      blocks.push(<div key={`li-${i}`} className="flex gap-2 pl-1"><span className="text-slate-400">•</span><span>{renderInlineMd(line.trim().replace(/^[-*+]\s+/, ''))}</span></div>)
    } else if (/^\d+\.\s+/.test(line.trim())) {
      const m = /^(\d+\.)\s+(.*)$/.exec(line.trim())
      if (m) blocks.push(<div key={`ol-${i}`} className="flex gap-2 pl-1"><span className="text-slate-400 font-mono text-[11.5px]">{m[1]}</span><span>{renderInlineMd(m[2])}</span></div>)
    } else if (/^---+$/.test(line.trim())) {
      blocks.push(<hr key={`hr-${i}`} className="border-slate-200 my-2" />)
    } else if (line.trim()) {
      blocks.push(<p key={`p-${i}`} className="text-slate-700">{renderInlineMd(line)}</p>)
    }
    i += 1
  }
  return blocks
}
