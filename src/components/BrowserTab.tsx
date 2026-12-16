import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  FolderGit2,
  Globe,
  History,
  Monitor,
  RefreshCw,
  Search,
  Smartphone,
  X,
} from 'lucide-react'
import {
  controlEmbeddedBrowser,
  fetchGitBranches,
  openNativeBrowserWindow,
  scanProjectFiles,
  setBrowserOccluded,
  syncEmbeddedBrowser,
  type ControlledBrowserResult,
} from '../utils/desktopApi'
import { Tooltip } from './ui/Tooltip'

interface Props {
  initialUrl?: string
  repoPath?: string
  onOpenFileInTree?: (file: string) => void
}

interface HistoryEntry {
  url: string
  title: string
  visitedAt: number
}

type OmnibarItem =
  | { id: string; kind: 'navigate'; url: string; title: string; subtitle: string }
  | { id: string; kind: 'history'; url: string; title: string; subtitle: string }
  | { id: string; kind: 'preset'; url: string; title: string; subtitle: string }
  | { id: string; kind: 'file'; file: string; title: string; subtitle: string }

const HISTORY_KEY = 'starark_browser_history'

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.slice(0, 15) : []
  } catch {
    return []
  }
}

function saveHistory(list: HistoryEntry[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 15)))
  } catch {
    // ignore storage errors
  }
}

function isSameWorkbenchOrigin(url: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    const parsed = new URL(url)
    return parsed.origin === window.location.origin
  } catch {
    return false
  }
}

function isLocalhostUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(parsed.hostname)
  } catch {
    return false
  }
}

const CODE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|py|rs|go|css|scss|less|html|json|md|mdx|sql|sh|ps1|yaml|yml|toml|lock|txt|env|vue|svelte)$/i

function looksLikeUrl(raw: string): boolean {
  const s = raw.trim()
  if (!s || /\s/.test(s)) return false
  if (/^https?:\/\//i.test(s)) return true
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(s)) return true
  if (CODE_EXT_RE.test(s)) return false
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/.*)?$/i.test(s)
}

function normalizeUrl(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)/i.test(s)) return `http://${s}`
  return `https://${s}`
}

function formatHostPath(url: string): string {
  try {
    const u = new URL(url)
    const path = u.pathname === '/' ? '' : u.pathname
    return `${u.host}${path}`.slice(0, 48)
  } catch {
    return url
  }
}

function toWebRepoUrl(raw: string): string {
  const s = raw.trim().replace(/\.git$/i, '')
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  const ssh = s.match(/^git@([^:]+):(.+)$/i)
  return ssh ? `https://${ssh[1]}/${ssh[2]}` : ''
}

function SiteIcon({ url }: { url: string }) {
  try {
    const u = new URL(url)
    if (isLocalhostUrl(url)) return <Globe size={13} className="text-blue-600 shrink-0" />
    return (
      <img
        src={`https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(u.hostname)}`}
        alt=""
        className="w-3.5 h-3.5 rounded-xs shrink-0"
        onError={(e) => {
          e.currentTarget.style.display = 'none'
        }}
      />
    )
  } catch {
    return <Globe size={13} className="text-slate-400 shrink-0" />
  }
}

export default function BrowserTab({ initialUrl = 'https://github.com', repoPath = '', onOpenFileInTree }: Props) {
  const isTauriEnv = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  const defaultUrl = isTauriEnv ? initialUrl : 'http://localhost:3000/'

  const [urlInput, setUrlInput] = useState(defaultUrl)
  const [activeUrl, setActiveUrl] = useState(defaultUrl)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop')
  const [agentVerify, setAgentVerify] = useState<ControlledBrowserResult | null>(null)
  const [occluded, setOccluded] = useState(false)
  const [mountErr, setMountErr] = useState('')
  const [probeState, setProbeState] = useState<'idle' | 'checking' | 'ok' | 'unreachable'>('idle')

  // Omnibar states
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [dropdownRect, setDropdownRect] = useState<{ top: number; left: number; width: number } | null>(null)
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory)
  const [repoWebUrl, setRepoWebUrl] = useState('')
  const [repoFiles, setRepoFiles] = useState<string[]>([])

  const omnibarRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const suppressFocusOpenRef = useRef(false)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const lastNavUrlRef = useRef<string>('')

  const isNested = typeof window !== 'undefined' && window.self !== window.top
  const isSelfUrl = isSameWorkbenchOrigin(activeUrl)
  const canEmbedNative = isTauriEnv && !isNested && !isSelfUrl
  const isExternalWebOnly = !isTauriEnv && !isNested && !isSelfUrl && !isLocalhostUrl(activeUrl)

  useEffect(() => {
    if (canEmbedNative || isNested || isSelfUrl || isExternalWebOnly || !isLocalhostUrl(activeUrl)) {
      setProbeState('ok')
      return
    }
    let cancelled = false
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 2200)
    setProbeState('checking')
    fetch(activeUrl, { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal })
      .then(() => {
        if (!cancelled) setProbeState('ok')
      })
      .catch(() => {
        if (!cancelled) setProbeState('unreachable')
      })
      .finally(() => window.clearTimeout(timer))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [activeUrl, reloadNonce, canEmbedNative, isNested, isSelfUrl, isExternalWebOnly])

  useEffect(() => {
    const onVerify = (ev: Event) => {
      const detail = (ev as CustomEvent<ControlledBrowserResult>).detail
      if (detail) setAgentVerify(detail)
    }
    const onOcclude = (ev: Event) => {
      const hidden = Boolean((ev as CustomEvent<{ hidden?: boolean }>).detail?.hidden)
      setOccluded(hidden)
    }
    window.addEventListener('starark:browser-verify', onVerify)
    window.addEventListener('starark:browser-occlude', onOcclude)
    return () => {
      window.removeEventListener('starark:browser-verify', onVerify)
      window.removeEventListener('starark:browser-occlude', onOcclude)
    }
  }, [])

  // Occlude native Tauri child WebView whenever Omnibar dropdown is open
  useEffect(() => {
    setBrowserOccluded('browser-omnibar', dropdownOpen)
    return () => setBrowserOccluded('browser-omnibar', false)
  }, [dropdownOpen])

  // Close Omnibar dropdown on outside click or Escape & track portal rect
  useEffect(() => {
    if (!dropdownOpen) return
    const updateRect = () => {
      const r = omnibarRef.current?.getBoundingClientRect()
      if (r) setDropdownRect({ top: r.bottom + 6, left: r.left, width: Math.max(r.width, 280) })
    }
    updateRect()
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (omnibarRef.current?.contains(target)) return
      const portalEl = document.getElementById('starark-omnibar-portal')
      if (portalEl?.contains(target)) return
      setDropdownOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        suppressFocusOpenRef.current = true
        setDropdownOpen(false)
        inputRef.current?.blur()
        window.setTimeout(() => {
          suppressFocusOpenRef.current = false
        }, 80)
      }
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', updateRect)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', updateRect)
    }
  }, [dropdownOpen])

  // Load repo remote URL & project files for Omnibar suggestions
  useEffect(() => {
    if (!repoPath) return
    void fetchGitBranches(repoPath).then((res) => {
      const web = res.config?.remoteUrl ? toWebRepoUrl(res.config.remoteUrl) : ''
      setRepoWebUrl(web)
    })
  }, [repoPath])

  useEffect(() => {
    if (!dropdownOpen || !repoPath || repoFiles.length > 0) return
    void scanProjectFiles(repoPath).then((res) => {
      if (res.ok) setRepoFiles(res.files)
    })
  }, [dropdownOpen, repoPath, repoFiles.length])

  // Sync native Tauri embedded Chromium WebView bounds & URL directly inside BrowserTab
  useEffect(() => {
    if (!isTauriEnv) return
    let resizeTimer: number | null = null

    const syncBounds = (navUrl?: string) => {
      const el = hostRef.current
      if (!el || !canEmbedNative || occluded) {
        void syncEmbeddedBrowser({ x: 0, y: 0, width: 200, height: 200, visible: false })
        return
      }
      const rect = el.getBoundingClientRect()
      if (rect.width < 40 || rect.height < 40) return
      void syncEmbeddedBrowser({
        url: navUrl,
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        visible: true,
      }).then((res) => {
        if (!res.ok) setMountErr(res.message)
        else setMountErr('')
      })
    }

    const scheduleResizeSync = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => syncBounds(), 60)
    }

    const shouldNav = lastNavUrlRef.current !== activeUrl
    if (shouldNav) lastNavUrlRef.current = activeUrl
    syncBounds(shouldNav ? activeUrl : undefined)

    const ro = new ResizeObserver(scheduleResizeSync)
    if (hostRef.current) ro.observe(hostRef.current)
    window.addEventListener('resize', scheduleResizeSync)

    return () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer)
      ro.disconnect()
      window.removeEventListener('resize', scheduleResizeSync)
      void syncEmbeddedBrowser({ x: 0, y: 0, width: 200, height: 200, visible: false })
    }
  }, [isTauriEnv, canEmbedNative, occluded, activeUrl, viewport])

  const recordVisit = (url: string, title?: string) => {
    setHistory((prev) => {
      const hostLabel = formatHostPath(url)
      const next: HistoryEntry[] = [
        { url, title: title || hostLabel, visitedAt: Date.now() },
        ...prev.filter((item) => item.url !== url),
      ].slice(0, 15)
      saveHistory(next)
      return next
    })
  }

  const navigate = (raw: string, title?: string) => {
    const clean = normalizeUrl(raw)
    if (!clean) return
    setUrlInput(clean)
    setActiveUrl(clean)
    setDropdownOpen(false)
    setReloadNonce((n) => n + 1)
    if (!isSameWorkbenchOrigin(clean)) {
      recordVisit(clean, title)
    }
  }

  const removeHistoryItem = (url: string) => {
    setHistory((prev) => {
      const next = prev.filter((item) => item.url !== url)
      saveHistory(next)
      return next
    })
  }

  const omnibarItems = useMemo<OmnibarItem[]>(() => {
    const q = urlInput.trim()
    const ql = q.toLowerCase()
    const items: OmnibarItem[] = []

    if (q && looksLikeUrl(q)) {
      const norm = normalizeUrl(q)
      items.push({
        id: `nav:${norm}`,
        kind: 'navigate',
        url: norm,
        title: `前往 ${formatHostPath(norm)}`,
        subtitle: norm,
      })
    }

    // History matches (or recent when empty / matches activeUrl)
    const histSource =
      q && ql !== activeUrl.toLowerCase()
        ? history.filter((h) => h.url.toLowerCase().includes(ql) || h.title.toLowerCase().includes(ql))
        : history
    for (const h of histSource.slice(0, 6)) {
      if (items.some((x) => x.kind === 'navigate' && x.url === h.url)) continue
      items.push({
        id: `hist:${h.url}`,
        kind: 'history',
        url: h.url,
        title: h.title,
        subtitle: formatHostPath(h.url),
      })
    }

    // Repo & local dev presets
    const presets: { url: string; title: string }[] = []
    if (repoWebUrl) {
      presets.push({ url: repoWebUrl, title: '当前仓库主页' })
      presets.push({
        url: repoWebUrl.includes('github.com') ? `${repoWebUrl}/pulls` : `${repoWebUrl}/-/merge_requests`,
        title: '查看 Pull / Merge Requests',
      })
    }
    presets.push(
      { url: 'https://github.com', title: 'GitHub' },
      { url: 'http://localhost:3000/', title: '本地开发端口 :3000' },
      { url: 'http://localhost:5174/', title: '本地开发端口 :5174' },
    )
    for (const p of presets) {
      if (isSameWorkbenchOrigin(p.url)) continue
      if (q && ql !== activeUrl.toLowerCase() && !p.url.toLowerCase().includes(ql) && !p.title.toLowerCase().includes(ql)) {
        continue
      }
      if (items.some((x) => 'url' in x && x.url === p.url)) continue
      items.push({
        id: `preset:${p.url}`,
        kind: 'preset',
        url: p.url,
        title: p.title,
        subtitle: formatHostPath(p.url),
      })
    }

    // File matches when searching non-URL keyword (always include files when not explicit http/localhost URL)
    if (q && ql !== activeUrl.toLowerCase() && !/^https?:\/\//i.test(q) && !/^(localhost|127\.0\.0\.1)/i.test(q) && onOpenFileInTree) {
      const matchedFiles = repoFiles.filter((f) => f.toLowerCase().includes(ql)).slice(0, 6)
      for (const f of matchedFiles) {
        items.push({
          id: `file:${f}`,
          kind: 'file',
          file: f,
          title: f.split('/').pop() || f,
          subtitle: f,
        })
      }
    }

    return items.slice(0, 10)
  }, [urlInput, activeUrl, history, repoWebUrl, repoFiles, onOpenFileInTree])

  useEffect(() => {
    setSelectedIdx(0)
  }, [urlInput, dropdownOpen])

  const executeOmnibarItem = (item: OmnibarItem) => {
    if (item.kind === 'file') {
      setDropdownOpen(false)
      onOpenFileInTree?.(item.file)
    } else {
      navigate(item.url, item.kind === 'navigate' ? undefined : item.title)
    }
  }

  return (
    <div className="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col bg-slate-50">
      <div className="shrink-0 px-2.5 py-2 bg-white border-b border-slate-100 flex items-center gap-1 relative z-30">
        {canEmbedNative && (
          <>
            <Tooltip content="后退" side="top">
              <button
                type="button"
                onClick={() => void controlEmbeddedBrowser('back')}
                aria-label="后退"
                className="h-7 w-6 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-slate-900 grid place-items-center shrink-0"
              >
                <ArrowLeft size={12} />
              </button>
            </Tooltip>
            <Tooltip content="前进" side="top">
              <button
                type="button"
                onClick={() => void controlEmbeddedBrowser('forward')}
                aria-label="前进"
                className="h-7 w-6 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-slate-900 grid place-items-center shrink-0"
              >
                <ArrowRight size={12} />
              </button>
            </Tooltip>
          </>
        )}

        <div ref={omnibarRef} className="relative flex-1 min-w-0">
          <div className="flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-slate-200 bg-[#FBFBFC] focus-within:border-slate-400 focus-within:bg-white transition min-w-0">
            <Search size={12} className="text-slate-400 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={urlInput}
              onFocus={(e) => {
                if (suppressFocusOpenRef.current) return
                setDropdownOpen(true)
                e.currentTarget.select()
              }}
              onChange={(e) => {
                setUrlInput(e.target.value)
                setDropdownOpen(true)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setDropdownOpen(true)
                  setSelectedIdx((i) => (omnibarItems.length > 0 ? (i + 1) % omnibarItems.length : 0))
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setDropdownOpen(true)
                  setSelectedIdx((i) => (omnibarItems.length > 0 ? (i - 1 + omnibarItems.length) % omnibarItems.length : 0))
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  suppressFocusOpenRef.current = true
                  setDropdownOpen(false)
                  inputRef.current?.blur()
                  window.setTimeout(() => {
                    suppressFocusOpenRef.current = false
                  }, 80)
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  if (dropdownOpen && omnibarItems[selectedIdx]) {
                    executeOmnibarItem(omnibarItems[selectedIdx])
                  } else {
                    navigate(urlInput)
                  }
                }
              }}
              placeholder="搜索文件或输入 URL..."
              className="flex-1 min-w-0 bg-transparent text-[11.5px] font-mono text-slate-700 placeholder:text-slate-400 outline-none"
            />
            {urlInput && (
              <button
                type="button"
                onClick={() => {
                  setUrlInput('')
                  setDropdownOpen(true)
                  inputRef.current?.focus()
                }}
                aria-label="清空输入"
                className="text-slate-400 hover:text-slate-700"
              >
                <X size={11} />
              </button>
            )}
          </div>

          {dropdownOpen &&
            omnibarItems.length > 0 &&
            dropdownRect &&
            typeof document !== 'undefined' &&
            createPortal(
              <div
                id="starark-omnibar-portal"
                style={{
                  position: 'fixed',
                  top: dropdownRect.top,
                  left: Math.min(dropdownRect.left, Math.max(8, window.innerWidth - dropdownRect.width - 8)),
                  width: dropdownRect.width,
                }}
                className="z-[9999] rounded-2xl border border-slate-200/90 bg-white shadow-2xl py-1.5 max-h-80 overflow-y-auto fade-up"
              >
                {omnibarItems.map((item, idx) => {
                  const active = idx === selectedIdx
                  return (
                    <div
                      key={item.id}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      className={`group flex items-center justify-between gap-2 px-3 py-1.5 mx-1 rounded-xl text-[12px] cursor-pointer transition ${
                        active ? 'bg-slate-100 text-slate-900' : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault()
                          executeOmnibarItem(item)
                        }}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                      >
                        {item.kind === 'file' ? (
                          <FileCode2 size={13} className="text-blue-600 shrink-0" />
                        ) : item.kind === 'history' ? (
                          <SiteIcon url={item.url} />
                        ) : item.kind === 'preset' && item.url === repoWebUrl ? (
                          <FolderGit2 size={13} className="text-slate-600 shrink-0" />
                        ) : item.kind === 'navigate' ? (
                          <Search size={13} className="text-blue-600 shrink-0" />
                        ) : (
                          <History size={13} className="text-slate-400 shrink-0" />
                        )}
                        <span className="truncate font-medium text-slate-800">{item.title}</span>
                        <span className="text-slate-400 truncate text-[11px] font-mono">— {item.subtitle}</span>
                      </button>
                      {item.kind === 'history' && (
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            removeHistoryItem(item.url)
                          }}
                          aria-label="移除历史记录"
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-slate-400 hover:text-rose-600 shrink-0"
                        >
                          <X size={11} />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>,
              document.body,
            )}
        </div>

        <Tooltip content="刷新页面" side="top">
          <button
            type="button"
            onClick={() => {
              if (canEmbedNative) void controlEmbeddedBrowser('reload')
              else setReloadNonce((n) => n + 1)
            }}
            aria-label="刷新预览页"
            className="h-7 w-7 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-900 grid place-items-center shrink-0"
          >
            <RefreshCw size={12} />
          </button>
        </Tooltip>
        {!isExternalWebOnly && (
          <Tooltip content={viewport === 'desktop' ? '切换为移动端视口 (390px)' : '切换为桌面端视口'} side="top">
            <button
              type="button"
              onClick={() => setViewport((v) => (v === 'desktop' ? 'mobile' : 'desktop'))}
              aria-label="切换预览视口"
              className={`h-7 w-7 rounded-lg border grid place-items-center shrink-0 ${
                viewport === 'mobile'
                  ? 'border-blue-300 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-500 hover:text-slate-900'
              }`}
            >
              {viewport === 'mobile' ? <Smartphone size={12} /> : <Monitor size={12} />}
            </button>
          </Tooltip>
        )}
        <Tooltip content="在外部浏览器窗口打开" side="top">
          <button
            type="button"
            onClick={() => void openNativeBrowserWindow(activeUrl)}
            aria-label="外部打开"
            className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 shrink-0"
          >
            <ExternalLink size={11} />
          </button>
        </Tooltip>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden p-2 flex flex-col items-center gap-2">
        {agentVerify && (
          <div className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] space-y-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800 truncate">
                <CheckCircle2 size={12} className={agentVerify.consoleErrors.length > 0 ? 'text-rose-500' : 'text-emerald-600'} />
                <span className="truncate">Agent 实证快照 · {agentVerify.url}</span>
              </div>
              <span className="font-mono text-[10px] text-slate-500 shrink-0">
                Errors={agentVerify.consoleErrors.length} · Failed={agentVerify.failedRequests.length}
              </span>
            </div>
            {agentVerify.screenshotDataUrl && (
              <img
                src={agentVerify.screenshotDataUrl}
                alt="Agent 浏览器实证截图"
                className="w-full max-h-40 object-cover object-top rounded border border-slate-200"
              />
            )}
          </div>
        )}

        {isNested || isSelfUrl ? (
          <div className="w-full h-full bg-white border border-slate-200 rounded-lg p-6 flex flex-col items-center justify-center text-center gap-3">
            <AlertTriangle size={22} className="text-amber-500" />
            <div className="text-xs font-semibold text-slate-800">
              {isNested ? '已拦截嵌套预览以防止递归套娃' : '该地址为 StarArk 工作台自身，已拦截自嵌套预览'}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {['https://github.com', 'http://localhost:3000/'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => navigate(preset)}
                  className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 font-mono text-[11px] text-slate-700"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        ) : canEmbedNative ? (
          <div
            ref={hostRef}
            className={`flex-1 min-h-0 rounded-lg border border-slate-200 bg-white overflow-hidden grid place-items-center ${
              viewport === 'mobile' ? 'w-[390px] max-w-full' : 'w-full'
            }`}
          >
            {mountErr ? (
              <div className="p-4 text-center space-y-2.5 max-w-xs">
                <div className="text-xs text-rose-600 break-words">{mountErr}</div>
                <button
                  type="button"
                  onClick={() => void openNativeBrowserWindow(activeUrl)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4268E8] text-white text-[11px] hover:bg-[#3557D0] transition"
                >
                  <ExternalLink size={12} /> 临时在外部窗口打开
                </button>
              </div>
            ) : occluded ? (
              <div className="text-xs text-slate-400">面板操作中，内嵌浏览器已暂隐…</div>
            ) : (
              <div className="text-xs text-slate-400">内嵌 Chromium 浏览器挂载中…</div>
            )}
          </div>
        ) : isExternalWebOnly ? (
          <div className="w-full h-full bg-white border border-slate-200 rounded-lg p-6 flex flex-col items-center justify-center text-center gap-3">
            <Globe size={24} className="text-slate-600" />
            <div className="text-xs font-semibold text-slate-900">当前为普通 Web 浏览器调试模式</div>
            <p className="text-[11.5px] text-slate-500 max-w-sm leading-relaxed">
              浏览器原生标签页禁止将 <span className="font-mono text-slate-700">{activeUrl}</span> 嵌套进 iframe；请在桌面客户端中使用内嵌 Chromium 浏览，或在新标签页打开。
            </p>
            <button
              type="button"
              onClick={() => window.open(activeUrl, '_blank', 'noopener,noreferrer')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] transition"
            >
              <ExternalLink size={13} /> 在新标签页打开
            </button>
          </div>
        ) : probeState === 'checking' ? (
          <div className="w-full h-full bg-white border border-slate-200 rounded-lg p-6 flex flex-col items-center justify-center text-center gap-2">
            <RefreshCw size={18} className="text-slate-400 animate-spin" />
            <div className="text-xs text-slate-500">正在检测预览地址 <span className="font-mono">{activeUrl}</span>…</div>
          </div>
        ) : probeState === 'unreachable' ? (
          <div className="w-full h-full bg-white border border-slate-200 rounded-lg p-6 flex flex-col items-center justify-center text-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 grid place-items-center">
              <Globe size={20} />
            </div>
            <div className="space-y-1">
              <div className="text-[13px] font-semibold text-slate-900">本地预览服务未连接</div>
              <p className="text-[11.5px] text-slate-500 max-w-sm leading-relaxed">
                未能连接到 <span className="font-mono text-slate-700">{activeUrl}</span>，请确认对应项目的前端开发服务器已启动，或切换至其它预览地址。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4268E8] text-white text-[11.5px] font-medium hover:bg-[#3557D0] transition"
              >
                <RefreshCw size={12} /> 重新检测
              </button>
              <button
                type="button"
                onClick={() => navigate('http://localhost:5174/')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 font-mono text-[11px] text-slate-700"
              >
                尝试 :5174
              </button>
              <button
                type="button"
                onClick={() => window.open(activeUrl, '_blank', 'noopener,noreferrer')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11.5px] text-slate-600"
              >
                <ExternalLink size={12} /> 外部打开
              </button>
            </div>
          </div>
        ) : (
          <div
            className={`relative isolate flex-1 min-h-0 bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs transition-all ${
              viewport === 'mobile' ? 'w-[390px] max-w-full' : 'w-full'
            } ${dropdownOpen ? 'hidden' : ''}`}
          >
            <iframe
              key={`${activeUrl}-${reloadNonce}`}
              src={activeUrl}
              title="StarArk 内置浏览器预览"
              className="w-full h-full border-0 bg-white block"
              sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
            />
          </div>
        )}
      </div>
    </div>
  )
}
