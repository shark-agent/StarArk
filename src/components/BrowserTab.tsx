import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FolderGit2,
  Globe,
  History,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  X,
} from 'lucide-react'
import {
  closeEmbeddedBrowserTab,
  controlEmbeddedBrowser,
  emitLiveBrowserState,
  fetchGitBranches,
  getEmbeddedBrowserMeta,
  getLatestBrowserOpenUrl,
  getLatestLiveBrowserState,
  liveBrowserAction,
  openNativeBrowserWindow,
  setBrowserOccluded,
  syncEmbeddedBrowser,
  type ControlledBrowserResult,
  type LiveBrowserStepState,
  type LiveStepHistoryItem,
} from '../utils/desktopApi'
import { Tooltip } from './ui/Tooltip'
import { useI18n } from '../i18n'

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

interface BrowserPageTab {
  id: string
  url: string
  title: string
}

const BROWSER_TABS_KEY = 'starark_browser_tabs'
const BROWSER_ACTIVE_TAB_KEY = 'starark_browser_active_tab'
const mountedTabUrls = new Map<string, string>()

const HISTORY_KEY = 'starark_browser_history'

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is HistoryEntry => Boolean(item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url.trim()) && looksLikeUrl(item.url)))
      .slice(0, 15)
  } catch {
    return []
  }
}

function saveHistory(list: HistoryEntry[]) {
  try {
    const clean = list.filter((item) => /^https?:\/\//i.test(item.url.trim()) && looksLikeUrl(item.url)).slice(0, 15)
    localStorage.setItem(HISTORY_KEY, JSON.stringify(clean))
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
  const [failed, setFailed] = useState(false)
  try {
    const u = new URL(url)
    if (isLocalhostUrl(url)) return <Globe size={13} className="text-blue-600 shrink-0" />
    if (failed) return <Globe size={13} className="text-slate-400 shrink-0" />
    return (
      <img
        src={`https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(u.hostname)}`}
        alt=""
        className="w-3.5 h-3.5 rounded-xs shrink-0"
        onError={() => setFailed(true)}
      />
    )
  } catch {
    return <Globe size={13} className="text-slate-400 shrink-0" />
  }
}

export default function BrowserTab({ initialUrl = 'https://github.com', repoPath = '', onOpenFileInTree: _onOpenFileInTree }: Props) {
  const { t } = useI18n()
  const isTauriEnv = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  const defaultUrl =
    getLatestLiveBrowserState()?.url ||
    getLatestBrowserOpenUrl() ||
    (isTauriEnv ? initialUrl : 'http://localhost:3000/')

  const [tabs, setTabs] = useState<BrowserPageTab[]>(() => {
    try {
      const raw = localStorage.getItem(BROWSER_TABS_KEY)
      const parsed = raw ? (JSON.parse(raw) as BrowserPageTab[]) : []
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.slice(0, 12).map((t, i) => ({
          id: typeof t.id === 'string' && t.id ? t.id : `tab-${i + 1}`,
          url: typeof t.url === 'string' ? t.url : defaultUrl,
          title: typeof t.title === 'string' && t.title ? t.title : t.url ? formatHostPath(t.url) : '新标签页',
        }))
      }
    } catch { /* ignore */ }
    return [{ id: 'tab-1', url: defaultUrl, title: formatHostPath(defaultUrl) }]
  })
  const [activeTabId, setActiveTabId] = useState<string>(() => {
    try {
      return localStorage.getItem(BROWSER_ACTIVE_TAB_KEY) || 'tab-1'
    } catch {
      return 'tab-1'
    }
  })
  const resolvedActiveTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0]
  const currentTabId = resolvedActiveTab?.id || 'tab-1'
  const [urlInput, setUrlInput] = useState(resolvedActiveTab ? resolvedActiveTab.url : defaultUrl)
  const [activeUrl, setActiveUrl] = useState(resolvedActiveTab ? resolvedActiveTab.url : defaultUrl)
  const activeTabIdRef = useRef(currentTabId)
  activeTabIdRef.current = currentTabId
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const suppressTabClickRef = useRef(false)
  const [dragState, setDragState] = useState<{ id: string; offsetX: number } | null>(null)

  const startTabDrag = (e: React.PointerEvent<HTMLDivElement>, tabId: string) => {
    if (e.button !== 0 || tabs.length <= 1) return
    if ((e.target as HTMLElement).closest('button')) return
    let anchorX = e.clientX
    let dragging = false
    document.body.style.userSelect = 'none'

    const onMove = (mv: PointerEvent) => {
      const dx = mv.clientX - anchorX
      if (!dragging && Math.abs(dx) > 5) {
        dragging = true
        suppressTabClickRef.current = true
      }
      if (!dragging) return

      let swapped = false
      for (const [otherId, el] of Object.entries(tabRefs.current)) {
        if (!el || otherId === tabId) continue
        const r = el.getBoundingClientRect()
        const mid = r.left + r.width / 2
        const selfEl = tabRefs.current[tabId]
        const selfLeft = selfEl ? selfEl.getBoundingClientRect().left : mv.clientX
        if ((mv.clientX > mid && selfLeft < r.left) || (mv.clientX < mid && selfLeft > r.left)) {
          const shift = selfLeft < r.left ? r.width + 4 : -(r.width + 4)
          anchorX += shift
          swapped = true
          setTabs((prev) => {
            const fromIdx = prev.findIndex((t) => t.id === tabId)
            const toIdx = prev.findIndex((t) => t.id === otherId)
            if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return prev
            const next = prev.slice()
            const [moved] = next.splice(fromIdx, 1)
            next.splice(toIdx, 0, moved)
            return next
          })
          break
        }
      }
      setDragState({ id: tabId, offsetX: swapped ? mv.clientX - anchorX : dx })
    }

    const onUp = () => {
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      setDragState(null)
      if (dragging) {
        window.setTimeout(() => {
          suppressTabClickRef.current = false
        }, 60)
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  useEffect(() => {
    try {
      localStorage.setItem(BROWSER_TABS_KEY, JSON.stringify(tabs))
      localStorage.setItem(BROWSER_ACTIVE_TAB_KEY, activeTabIdRef.current)
    } catch { /* ignore */ }
  }, [tabs, activeTabId])

  const updateActiveTab = (url: string, title?: string) => {
    const targetId = activeTabIdRef.current
    setTabs((prev) =>
      prev.map((t) => (t.id === targetId ? { ...t, url, title: title || formatHostPath(url) } : t)),
    )
  }

  const selectTab = (id: string) => {
    const target = tabs.find((t) => t.id === id)
    if (!target) return
    setActiveTabId(target.id)
    setUrlInput(target.url)
    setActiveUrl(target.url)
  }

  const openNewTab = (rawUrl?: string) => {
    const url = rawUrl ? normalizeUrl(rawUrl) : ''
    const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const nextTab: BrowserPageTab = { id, url, title: url ? formatHostPath(url) : '新标签页' }
    setTabs((prev) => [...prev.slice(-11), nextTab])
    setActiveTabId(id)
    setUrlInput(url)
    setActiveUrl(url)
    if (!rawUrl) {
      window.setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, 40)
    }
  }

  const closeTab = (id: string) => {
    if (tabs.length <= 1) {
      const onlyId = tabs[0]?.id || 'tab-1'
      mountedTabUrlsRef.current.delete(onlyId)
      void closeEmbeddedBrowserTab(onlyId)
      setTabs([{ id: onlyId, url: '', title: '新标签页' }])
      setUrlInput('')
      setActiveUrl('')
      return
    }
    mountedTabUrlsRef.current.delete(id)
    void closeEmbeddedBrowserTab(id)
    const idx = tabs.findIndex((t) => t.id === id)
    const nextTabs = tabs.filter((t) => t.id !== id)
    setTabs(nextTabs)
    if (id === activeTabIdRef.current) {
      const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)] ?? nextTabs[0]
      if (fallback) {
        setActiveTabId(fallback.id)
        setUrlInput(fallback.url)
        setActiveUrl(fallback.url)
      }
    }
  }
  const [reloadNonce, setReloadNonce] = useState(0)
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop')
  const [agentVerify, setAgentVerify] = useState<ControlledBrowserResult | null>(null)
  const [liveStep, setLiveStep] = useState<LiveBrowserStepState | null>(() => getLatestLiveBrowserState())
  const [replayStep, setReplayStep] = useState<LiveStepHistoryItem | null>(null)
  const [takeoverText, setTakeoverText] = useState('')
  const [takeoverBusy, setTakeoverBusy] = useState(false)
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const [occluded, setOccluded] = useState(false)
  const [mountErr, setMountErr] = useState('')
  const [probeState, setProbeState] = useState<'idle' | 'checking' | 'ok' | 'unreachable'>('idle')

  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory)
  const [repoWebUrl, setRepoWebUrl] = useState('')

  const inputRef = useRef<HTMLInputElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const mountedTabUrlsRef = useRef<Map<string, string>>(mountedTabUrls)

  const hasActiveUrl = Boolean(activeUrl.trim())
  const isNested = typeof window !== 'undefined' && window.self !== window.top
  const isSelfUrl = hasActiveUrl && isSameWorkbenchOrigin(activeUrl)
  const canEmbedNative = isTauriEnv && !isNested && !isSelfUrl && hasActiveUrl
  const isExternalWebOnly = !isTauriEnv && !isNested && !isSelfUrl && hasActiveUrl && !isLocalhostUrl(activeUrl)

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
    const initialLive = getLatestLiveBrowserState()
    if (initialLive?.url) {
      setUrlInput(initialLive.url)
      setActiveUrl(initialLive.url)
      updateActiveTab(initialLive.url)
    }
    const onVerify = (ev: Event) => {
      const detail = (ev as CustomEvent<ControlledBrowserResult>).detail
      if (detail && !getLatestLiveBrowserState()) setAgentVerify(detail)
    }
    const onLiveStep = (ev: Event) => {
      const detail = (ev as CustomEvent<LiveBrowserStepState>).detail
      if (detail) {
        setLiveStep(detail)
        setAgentVerify(null)
        setReplayStep(null)
        if (detail.url) {
          setUrlInput(detail.url)
          setActiveUrl(detail.url)
          updateActiveTab(detail.url)
        }
      }
    }
    const onBrowserOpen = (ev: Event) => {
      const openUrl = (ev as CustomEvent<{ url?: string }>).detail?.url
      if (openUrl) {
        setTabs((prev) => {
          const existing = prev.find((t) => t.url === openUrl)
          if (existing) {
            setActiveTabId(existing.id)
            setUrlInput(existing.url)
            setActiveUrl(existing.url)
            return prev
          }
          const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          setActiveTabId(id)
          setUrlInput(openUrl)
          setActiveUrl(openUrl)
          return [...prev.slice(-11), { id, url: openUrl, title: formatHostPath(openUrl) }]
        })
      }
    }
    const onOcclude = (ev: Event) => {
      const hidden = Boolean((ev as CustomEvent<{ hidden?: boolean }>).detail?.hidden)
      setOccluded(hidden)
    }
    window.addEventListener('starark:browser-verify', onVerify)
    window.addEventListener('starark:browser-live-step', onLiveStep)
    window.addEventListener('starark:browser-open', onBrowserOpen)
    window.addEventListener('starark:browser-occlude', onOcclude)
    return () => {
      window.removeEventListener('starark:browser-verify', onVerify)
      window.removeEventListener('starark:browser-live-step', onLiveStep)
      window.removeEventListener('starark:browser-open', onBrowserOpen)
      window.removeEventListener('starark:browser-occlude', onOcclude)
    }
  }, [])

  // Occlude native Tauri child WebView whenever Omnibar dropdown or live Agent overlay is open
  useEffect(() => {
    const hasLiveOverlay = Boolean(liveStep) && !canEmbedNative
    setBrowserOccluded('browser-live-overlay', hasLiveOverlay)
    return () => setBrowserOccluded('browser-live-overlay', false)
  }, [Boolean(liveStep), canEmbedNative])

  // Load repo remote URL for New Tab quick card
  useEffect(() => {
    if (!repoPath) return
    void fetchGitBranches(repoPath).then((res) => {
      const web = res.config?.remoteUrl ? toWebRepoUrl(res.config.remoteUrl) : ''
      setRepoWebUrl(web)
    })
  }, [repoPath])

  // Sync native Tauri embedded Chromium WebView bounds & URL directly inside BrowserTab
  useEffect(() => {
    if (!isTauriEnv) return
    let rafId: number | null = null

    const syncBounds = (navUrl?: string) => {
      const el = hostRef.current
      if (!el || !canEmbedNative || occluded) {
        void syncEmbeddedBrowser({ tabId: currentTabId, x: 0, y: 0, width: 200, height: 200, visible: false })
        return false
      }
      const rect = el.getBoundingClientRect()
      if (rect.width < 40 || rect.height < 40) return false
      void syncEmbeddedBrowser({
        tabId: currentTabId,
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
      return true
    }

    const scheduleResizeSync = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        const needInitial = !mountedTabUrlsRef.current.has(currentTabId) && Boolean(activeUrl.trim())
        const ok = syncBounds(needInitial ? activeUrl : undefined)
        if (ok && needInitial) mountedTabUrlsRef.current.set(currentTabId, activeUrl)
      })
    }

    const lastForTab = mountedTabUrlsRef.current.get(currentTabId)
    const shouldNav = lastForTab !== activeUrl
    const synced = syncBounds(shouldNav ? activeUrl : undefined)
    if (synced && shouldNav) mountedTabUrlsRef.current.set(currentTabId, activeUrl)

    const ro = new ResizeObserver(scheduleResizeSync)
    if (hostRef.current) ro.observe(hostRef.current)
    window.addEventListener('resize', scheduleResizeSync)

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      ro.disconnect()
      window.removeEventListener('resize', scheduleResizeSync)
      void syncEmbeddedBrowser({ tabId: currentTabId, x: 0, y: 0, width: 200, height: 200, visible: false })
    }
  }, [isTauriEnv, canEmbedNative, occluded, currentTabId, activeUrl, viewport])

  useEffect(() => {
    if (!isTauriEnv || !canEmbedNative || occluded) return
    const timer = window.setInterval(() => {
      void getEmbeddedBrowserMeta(currentTabId).then(({ url: actualUrl, title: docTitle }) => {
        if (!actualUrl || actualUrl === 'about:blank') return
        const cleanTitle = docTitle.trim()
        const urlChanged = mountedTabUrlsRef.current.get(currentTabId) !== actualUrl
        if (urlChanged) {
          mountedTabUrlsRef.current.set(currentTabId, actualUrl)
          setActiveUrl(actualUrl)
          updateActiveTab(actualUrl, cleanTitle || undefined)
          if (document.activeElement !== inputRef.current) {
            setUrlInput(actualUrl)
          }
        } else if (cleanTitle) {
          setTabs((prev) =>
            prev.map((t) => (t.id === currentTabId && t.title !== cleanTitle ? { ...t, title: cleanTitle } : t)),
          )
        }
      })
    }, 700)
    return () => window.clearInterval(timer)
  }, [isTauriEnv, canEmbedNative, occluded, currentTabId])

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
    updateActiveTab(clean, title)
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

  return (
    <div className="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col bg-[#F4F6F9]">
      <div className="shrink-0 px-2 pt-1 bg-[#F4F6F9] flex items-center gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const isActive = tab.id === resolvedActiveTab?.id
          return (
            <div
              key={tab.id}
              ref={(el) => { tabRefs.current[tab.id] = el }}
              role="tab"
              aria-selected={isActive}
              draggable={false}
              onPointerDown={(e) => startTabDrag(e, tab.id)}
              onClick={() => {
                if (suppressTabClickRef.current) return
                selectTab(tab.id)
              }}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  closeTab(tab.id)
                }
              }}
              style={
                dragState?.id === tab.id
                  ? { transform: `translateX(${dragState.offsetX}px)` }
                  : undefined
              }
              className={`group h-7 max-w-[156px] min-w-[80px] pl-2 pr-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium shrink-0 cursor-pointer select-none ${
                dragState?.id === tab.id
                  ? 'relative z-20 shadow-md bg-white text-slate-900 rounded-lg cursor-grabbing'
                  : 'transition-all duration-150'
              } ${
                dragState?.id !== tab.id && isActive
                  ? 'bg-white text-slate-900 rounded-t-lg shadow-2xs'
                  : dragState?.id !== tab.id
                    ? 'text-slate-500 hover:bg-white/60 hover:text-slate-800 rounded-lg mb-0.5'
                    : ''
              }`}
            >
              <SiteIcon url={tab.url} />
              <span className="truncate flex-1 text-left">
                {!tab.url.trim() || tab.title === '新标签页' ? t('browser.newTab') : (tab.title || formatHostPath(tab.url))}
              </span>
              {(tabs.length > 1 || Boolean(tab.url.trim())) && (
                <button
                  type="button"
                  aria-label={t('browser.closeTab')}
                  onClick={(e) => {
                    e.stopPropagation()
                    closeTab(tab.id)
                  }}
                  className={`w-4 h-4 rounded-full grid place-items-center shrink-0 hover:bg-slate-200/80 text-slate-400 hover:text-slate-700 transition-opacity ${
                    isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  <X size={10} />
                </button>
              )}
            </div>
          )
        })}
        <Tooltip content={t('browser.newTabBtn')} side="bottom">
          <button
            type="button"
            aria-label={t('browser.newTabBtn')}
            onClick={() => openNewTab()}
            className="w-6 h-6 mb-0.5 rounded-full grid place-items-center text-slate-500 hover:bg-white hover:text-slate-900 shrink-0 transition-colors"
          >
            <Plus size={13} />
          </button>
        </Tooltip>
      </div>
      <div className="shrink-0 px-2.5 py-2 bg-white flex items-center gap-1 relative z-30">
        {canEmbedNative && (
          <div className="flex items-center gap-0.5 shrink-0">
            <Tooltip content={t('browser.back')} side="top">
              <button
                type="button"
                onClick={() => void controlEmbeddedBrowser('back', currentTabId)}
                aria-label={t('browser.back')}
                className="h-7 w-7 rounded-full border border-slate-200/85 bg-[#F4F6F9] text-slate-600 hover:bg-[#ECEEF2] hover:border-slate-300 hover:text-slate-900 grid place-items-center shrink-0 transition-colors"
              >
                <ArrowLeft size={13} />
              </button>
            </Tooltip>
            <Tooltip content={t('browser.forward')} side="top">
              <button
                type="button"
                onClick={() => void controlEmbeddedBrowser('forward', currentTabId)}
                aria-label={t('browser.forward')}
                className="h-7 w-7 rounded-full border border-slate-200/85 bg-[#F4F6F9] text-slate-600 hover:bg-[#ECEEF2] hover:border-slate-300 hover:text-slate-900 grid place-items-center shrink-0 transition-colors"
              >
                <ArrowRight size={13} />
              </button>
            </Tooltip>
          </div>
        )}

        <div className="relative flex-1 min-w-0 mx-0.5">
          <div className="flex items-center gap-1.5 h-8 pl-3 pr-1.5 rounded-full border border-transparent bg-[#F3F4F6] hover:bg-[#ECEEF2] focus-within:bg-white focus-within:border-[#4268E8]/40 focus-within:ring-2 focus-within:ring-[#4268E8]/15 transition-all min-w-0">
            <Search size={12} className="text-slate-400 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={urlInput}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  inputRef.current?.blur()
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  navigate(urlInput)
                }
              }}
              placeholder={t('browser.urlPlaceholder')}
              className="flex-1 min-w-0 bg-transparent text-[11.5px] font-mono text-slate-700 placeholder:text-slate-400 outline-none"
            />
            {urlInput && (
              <button
                type="button"
                onClick={() => {
                  setUrlInput('')
                  inputRef.current?.focus()
                }}
                aria-label={t('browser.clearUrl')}
                className="w-5 h-5 rounded-full grid place-items-center shrink-0 bg-slate-200/75 text-slate-600 hover:text-slate-900 hover:bg-slate-300/80 transition-colors"
              >
                <X size={11} />
              </button>
            )}
          </div>
        </div>

        <Tooltip content={t('browser.refresh')} side="top">
          <button
            type="button"
            onClick={() => {
              if (canEmbedNative) void controlEmbeddedBrowser('reload', currentTabId)
              else setReloadNonce((n) => n + 1)
            }}
            aria-label={t('browser.refreshAria')}
            className="h-7 w-7 rounded-full border border-slate-200/85 bg-[#F4F6F9] text-slate-600 hover:bg-[#ECEEF2] hover:border-slate-300 hover:text-slate-900 grid place-items-center shrink-0 transition-colors"
          >
            <RefreshCw size={13} />
          </button>
        </Tooltip>
        <Tooltip content={viewport === 'desktop' ? t('browser.viewportDesktopTip') : t('browser.viewportMobileTip')} side="top">
          <button
            type="button"
            onClick={() => setViewport((v) => (v === 'desktop' ? 'mobile' : 'desktop'))}
            aria-label={t('browser.viewportAria')}
            aria-pressed={viewport === 'mobile'}
            title={viewport === 'desktop' ? t('browser.viewportDesktop') : t('browser.viewportMobile')}
            className={`h-7 w-7 rounded-full border grid place-items-center shrink-0 transition-colors ${
              viewport === 'mobile'
                ? 'border-blue-300 bg-[#EEF2FF] text-[#4268E8]'
                : 'border-slate-200/85 bg-[#F4F6F9] text-slate-600 hover:bg-[#ECEEF2] hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            {viewport === 'mobile' ? <Smartphone size={13} /> : <Monitor size={13} />}
          </button>
        </Tooltip>
        <Tooltip content={t('browser.openExternalTip')} side="top">
          <button
            type="button"
            onClick={() => void openNativeBrowserWindow(activeUrl)}
            aria-label={t('browser.openExternalAria')}
            className="h-7 w-7 rounded-full border border-slate-200/85 bg-[#F4F6F9] text-slate-600 hover:bg-[#ECEEF2] hover:border-slate-300 hover:text-slate-900 grid place-items-center shrink-0 transition-colors"
          >
            <ExternalLink size={12} />
          </button>
        </Tooltip>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden p-2 flex flex-col items-center gap-2">
        {liveStep && canEmbedNative && (
          <div className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2 shrink-0 shadow-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              {liveStep.active ? (
                <RefreshCw size={12} className="text-[#4268E8] animate-spin shrink-0" />
              ) : (
                <CheckCircle2
                  size={12}
                  className={
                    liveStep.status === 'error' || liveStep.consoleErrors.length > 0
                      ? 'text-rose-500 shrink-0'
                      : 'text-emerald-600 shrink-0'
                  }
                />
              )}
              <span className="font-semibold text-slate-800 shrink-0">
                {liveStep.active
                  ? `Agent 操控中 ${liveStep.stepIndex}/${liveStep.totalSteps}`
                  : `Agent 操作完成 ${liveStep.stepIndex}/${liveStep.totalSteps}`}
              </span>
              <span className="text-slate-500 truncate" title={liveStep.stepLabel}>
                · {liveStep.stepLabel}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-[10px] text-slate-400">
                Errors={liveStep.consoleErrors.length} · Failed={liveStep.failedRequests.length}
              </span>
              <button
                type="button"
                onClick={() => { setLiveStep(null); setReplayStep(null); setAgentVerify(null) }}
                aria-label="隐藏状态栏"
                className="text-slate-400 hover:text-slate-700"
              >
                <X size={12} />
              </button>
            </div>
          </div>
        )}

        {liveStep && !canEmbedNative ? (
          (() => {
            const vpW = liveStep.viewportWidth || 1280
            const vpH = liveStep.viewportHeight || 800
            const displayShot = replayStep?.screenshotDataUrl ?? liveStep.screenshotDataUrl
            const displayCursor = replayStep ? replayStep.cursor : liveStep.cursor
            const displayRect = replayStep ? replayStep.highlightRect : liveStep.highlightRect
            const canTakeover = !liveStep.active && !replayStep && Boolean(displayShot)

            const runManualAction = async (
              payload: Parameters<typeof liveBrowserAction>[0],
              label: string,
            ) => {
              if (takeoverBusy) return
              setTakeoverBusy(true)
              try {
                const res = await liveBrowserAction({ sessionId: 'agent-live', ...payload })
                if (res.ok) {
                  emitLiveBrowserState({
                    ...liveStep,
                    active: false,
                    url: res.url || liveStep.url,
                    title: res.title || liveStep.title,
                    stepLabel: label,
                    status: res.consoleErrors?.length ? 'error' : 'ok',
                    screenshotDataUrl: res.screenshotDataUrl || liveStep.screenshotDataUrl,
                    consoleErrors: res.consoleErrors ?? liveStep.consoleErrors,
                    failedRequests: res.failedRequests ?? liveStep.failedRequests,
                    cursor: res.cursor ?? liveStep.cursor,
                    highlightRect: res.highlightRect,
                    viewportWidth: res.viewportWidth ?? vpW,
                    viewportHeight: res.viewportHeight ?? vpH,
                    message: undefined,
                  })
                } else {
                  emitLiveBrowserState({ ...liveStep, status: 'error', message: res.message || `${label}失败` })
                }
              } finally {
                setTakeoverBusy(false)
              }
            }

            return (
              <div className="w-full h-full rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] flex flex-col gap-2 shadow-sm">
                <div className="flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800 truncate">
                    {liveStep.active || takeoverBusy ? (
                      <RefreshCw size={12} className="text-[#4268E8] animate-spin shrink-0" />
                    ) : (
                      <CheckCircle2
                        size={12}
                        className={
                          liveStep.status === 'error' || liveStep.consoleErrors.length > 0
                            ? 'text-rose-500 shrink-0'
                            : 'text-emerald-600 shrink-0'
                        }
                      />
                    )}
                    <span className="truncate">
                      {replayStep
                        ? `历史回放 · 步骤 ${replayStep.stepIndex}`
                        : liveStep.active
                          ? `Agent 实时操控中 · ${liveStep.stepIndex}/${liveStep.totalSteps}`
                          : `Agent 浏览器操作完成 · ${liveStep.stepIndex}/${liveStep.totalSteps}`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[10px] text-slate-500">
                      Errors={liveStep.consoleErrors.length} · Failed={liveStep.failedRequests.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => { setLiveStep(null); setReplayStep(null); setAgentVerify(null) }}
                      title="切回常规浏览视图"
                      aria-label="切回常规浏览视图"
                      className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-[10px] text-slate-600 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center gap-1"
                    >
                      <span>切回浏览</span>
                      <X size={11} />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 bg-slate-50 rounded px-2 py-1 border border-slate-100 shrink-0">
                  <span className="truncate" title={replayStep ? replayStep.label : liveStep.stepLabel}>
                    {replayStep ? replayStep.label : liveStep.stepLabel}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {replayStep && (
                      <button
                        type="button"
                        onClick={() => setReplayStep(null)}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-[#4268E8] text-white hover:bg-[#3557D0]"
                      >
                        回到最新
                      </button>
                    )}
                    {(replayStep?.title || liveStep.title) && (
                      <span className="text-[10px] text-slate-400 truncate max-w-[120px]">
                        {replayStep?.title || liveStep.title}
                      </span>
                    )}
                  </div>
                </div>

                {liveStep.message && !replayStep && (
                  <div className="text-[11px] text-rose-600 bg-rose-50 border border-rose-100 rounded px-2 py-1 break-words shrink-0">
                    {liveStep.message}
                  </div>
                )}

                <div className="flex-1 min-h-0 flex items-center justify-center rounded border border-slate-200 bg-slate-100/70 overflow-hidden p-1">
                  {displayShot ? (
                    <div
                      ref={canvasRef}
                      onClick={(e) => {
                        if (!canTakeover || !canvasRef.current) return
                        const r = canvasRef.current.getBoundingClientRect()
                        const x = Math.round(((e.clientX - r.left) / r.width) * vpW)
                        const y = Math.round(((e.clientY - r.top) / r.height) * vpH)
                        void runManualAction({ action: 'click', x, y }, `人工接管点击 (${x}, ${y})`)
                      }}
                      onWheel={(e) => {
                        if (!canTakeover) return
                        e.preventDefault()
                        void runManualAction({ action: 'scroll', deltaY: e.deltaY }, e.deltaY > 0 ? '人工向下滚动' : '人工向上滚动')
                      }}
                      title={canTakeover ? '点击画面可直接人工接管操作，滚轮可滚动页面' : undefined}
                      className={`relative w-full max-h-full aspect-[16/10] rounded bg-white shadow-sm overflow-hidden select-none ${
                        canTakeover ? 'cursor-crosshair' : ''
                      }`}
                    >
                      <img
                        src={displayShot}
                        alt="Agent 实时浏览器画面"
                        draggable={false}
                        className="w-full h-full object-fill block pointer-events-none"
                      />

                      {liveStep.active && (
                        <div className="pointer-events-none absolute top-2 right-2 z-20 px-2 py-0.5 rounded-full bg-slate-900/75 text-white text-[10px] inline-flex items-center gap-1 backdrop-blur-sm">
                          <RefreshCw size={10} className="animate-spin" />
                          <span>执行中…</span>
                        </div>
                      )}

                      {displayRect && displayRect.width > 0 && displayRect.height > 0 && (
                        <div
                          className="pointer-events-none absolute border-2 border-[#4268E8] bg-[#4268E8]/10 rounded-sm transition-all duration-300"
                          style={{
                            left: `${(displayRect.left / vpW) * 100}%`,
                            top: `${(displayRect.top / vpH) * 100}%`,
                            width: `${(displayRect.width / vpW) * 100}%`,
                            height: `${(displayRect.height / vpH) * 100}%`,
                          }}
                        />
                      )}

                      {displayCursor && (
                        <div
                          className="pointer-events-none absolute z-10 transition-all duration-300 ease-out"
                          style={{
                            left: `${Math.min(Math.max((displayCursor.x / vpW) * 100, 1), 98)}%`,
                            top: `${Math.min(Math.max((displayCursor.y / vpH) * 100, 1), 98)}%`,
                          }}
                        >
                          {displayCursor.action === 'click' && (
                            <span className="absolute -left-2.5 -top-2.5 w-5 h-5 rounded-full border-2 border-[#4268E8] bg-[#4268E8]/25 animate-ping" />
                          )}
                          <i className="ri-cursor-fill text-[#4268E8] drop-shadow text-[16px] leading-none" aria-hidden="true" />
                          <span className="ml-3 -mt-1 inline-block px-1.5 py-0.5 rounded bg-[#4268E8] text-white text-[9px] font-medium shadow">
                            {liveStep.stepLabel.startsWith('人工') ? '人工' : 'Agent'}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-2 text-slate-500">
                      <RefreshCw size={18} className="animate-spin text-[#4268E8]" />
                      <span>正在打开并等待页面渲染…</span>
                    </div>
                  )}
                </div>

                {canTakeover && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (!takeoverText.trim()) return
                      const txt = takeoverText
                      setTakeoverText('')
                      void runManualAction({ action: 'type', text: txt, submit: true }, `人工输入 "${txt.slice(0, 20)}"`)
                    }}
                    className="flex items-center gap-1.5 shrink-0"
                  >
                    <input
                      type="text"
                      value={takeoverText}
                      onChange={(e) => setTakeoverText(e.target.value)}
                      placeholder="人工接管：点击上方页面后在此输入文本并回车…"
                      className="flex-1 h-7 px-2 rounded border border-slate-200 bg-slate-50 text-[11px] text-slate-700 focus:outline-none focus:border-[#4268E8] focus:bg-white"
                    />
                    <button
                      type="submit"
                      disabled={takeoverBusy || !takeoverText.trim()}
                      className="h-7 px-2.5 rounded bg-slate-800 text-white text-[11px] hover:bg-slate-700 disabled:opacity-40"
                    >
                      发送
                    </button>
                  </form>
                )}

                {liveStep.history && liveStep.history.length > 0 && (
                  <div className="flex items-center gap-1 overflow-x-auto pb-0.5 shrink-0">
                    {liveStep.history.map((item) => {
                      const selected = replayStep?.stepIndex === item.stepIndex && replayStep?.timestamp === item.timestamp
                      return (
                        <button
                          key={`${item.stepIndex}-${item.timestamp}`}
                          type="button"
                          title={item.label}
                          onClick={() => setReplayStep(selected ? null : item)}
                          className={`px-2 py-0.5 rounded border text-[10px] whitespace-nowrap transition ${
                            selected
                              ? 'border-[#4268E8] bg-[#4268E8] text-white'
                              : item.status === 'error'
                                ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {item.stepIndex}. {item.label.slice(0, 18)}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })()
        ) : (
          <>
            {agentVerify && (
              <div className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] space-y-1.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800 truncate">
                    <CheckCircle2 size={12} className={agentVerify.consoleErrors.length > 0 ? 'text-rose-500' : 'text-emerald-600'} />
                    <span className="truncate">{t('browser.agentSnapshot', { url: agentVerify.url })}</span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500 shrink-0">
                    Errors={agentVerify.consoleErrors.length} · Failed={agentVerify.failedRequests.length}
                  </span>
                </div>
                {agentVerify.screenshotDataUrl && (
                  <img
                    src={agentVerify.screenshotDataUrl}
                    alt={t('browser.agentScreenshotAlt')}
                    className="w-full max-h-40 object-cover object-top rounded border border-slate-200"
                  />
                )}
              </div>
            )}

            {!hasActiveUrl ? (
          <div className="w-full h-full bg-white border border-slate-200/80 rounded-xl overflow-y-auto p-5 sm:p-6">
            <div className="max-w-md mx-auto space-y-5 py-2">
              <div className="text-center space-y-1.5">
                <div className="w-9 h-9 rounded-2xl bg-[#EEF2FF] text-[#4268E8] grid place-items-center mx-auto">
                  <Globe size={18} />
                </div>
                <div className="text-[14px] font-semibold text-slate-900">{t('browser.newTab')}</div>
                <div className="text-[11px] text-slate-400">{t('browser.newTabDesc')}</div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (urlInput.trim()) navigate(urlInput)
                }}
                className="flex items-center gap-2 h-9 px-3.5 rounded-full border border-slate-200/90 bg-[#F6F7F9] focus-within:bg-white focus-within:border-[#4268E8]/50 focus-within:ring-2 focus-within:ring-[#4268E8]/15 transition-all"
              >
                <Search size={13} className="text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder={t('browser.newTabPlaceholder')}
                  className="flex-1 min-w-0 bg-transparent text-[12px] text-slate-800 placeholder:text-slate-400 outline-none"
                />
                {urlInput.trim() && (
                  <button
                    type="submit"
                    className="h-6 px-2.5 rounded-full bg-[#4268E8] text-white text-[11px] font-medium hover:bg-[#3557D0] shrink-0 transition-colors"
                  >
                    {t('browser.go')}
                  </button>
                )}
              </form>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-slate-500">{t('browser.localDev')}</div>
                <div className="grid grid-cols-2 gap-2">
                  {repoWebUrl && (
                    <button
                      type="button"
                      onClick={() => navigate(repoWebUrl, t('browser.repoRemote'))}
                      className="col-span-2 flex items-center gap-2.5 p-2.5 rounded-xl border border-[#C7D2FE]/80 bg-[#EEF2FF]/60 hover:bg-[#EEF2FF] text-left transition-colors"
                    >
                      <FolderGit2 size={15} className="text-[#4268E8] shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11.5px] font-semibold text-slate-900 truncate">{t('browser.repoRemote')}</div>
                        <div className="text-[10.5px] font-mono text-slate-500 truncate">{formatHostPath(repoWebUrl)}</div>
                      </div>
                    </button>
                  )}
                  {[
                    { label: t('browser.viteDev'), url: 'http://localhost:5173/' },
                    { label: 'React / Next.js', url: 'http://localhost:3000/' },
                    { label: t('browser.tauriDev'), url: 'http://localhost:1420/' },
                    { label: t('browser.backendDev'), url: 'http://localhost:8080/' },
                  ].map((port) => (
                    <button
                      key={port.url}
                      type="button"
                      onClick={() => navigate(port.url, port.label)}
                      className="flex items-center gap-2 p-2 rounded-xl border border-slate-200/80 bg-[#FAFBFD] hover:bg-slate-100/80 hover:border-slate-300/80 text-left transition-colors"
                    >
                      <Globe size={13} className="text-[#4268E8] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-slate-800 truncate">{port.label}</div>
                        <div className="text-[10px] font-mono text-slate-400 truncate">{formatHostPath(port.url)}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-slate-500">{t('browser.commonNav')}</div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: 'GitHub', url: 'https://github.com' },
                    { label: t('browser.mdnDocs'), url: t('browser.mdnUrl') },
                    { label: 'Can I Use', url: 'https://caniuse.com' },
                    { label: t('browser.npmRegistry'), url: 'https://www.npmjs.com' },
                    { label: 'Crates.io', url: 'https://crates.io' },
                    { label: 'Stack Overflow', url: 'https://stackoverflow.com' },
                  ].map((site) => (
                    <button
                      key={site.url}
                      type="button"
                      onClick={() => navigate(site.url, site.label)}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-xl border border-slate-200/80 bg-white hover:bg-slate-50 hover:border-slate-300 text-left transition-colors min-w-0"
                    >
                      <SiteIcon url={site.url} />
                      <span className="text-[11px] font-medium text-slate-700 truncate">{site.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {history.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                      <History size={11} /> {t('browser.recentHistory')}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {history.slice(0, 6).map((h) => (
                      <div
                        key={h.url}
                        className="group flex items-center gap-2 px-2.5 py-1.5 rounded-xl hover:bg-slate-50 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => navigate(h.url, h.title)}
                          className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        >
                          <SiteIcon url={h.url} />
                          <span className="text-[11.5px] font-medium text-slate-700 truncate">{h.title || formatHostPath(h.url)}</span>
                          <span className="text-[10.5px] font-mono text-slate-400 truncate ml-auto">{formatHostPath(h.url)}</span>
                        </button>
                        <button
                          type="button"
                          aria-label={t('browser.removeHistory')}
                          onClick={() => removeHistoryItem(h.url)}
                          className="w-5 h-5 rounded-full grid place-items-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                        >
                          <X size={10} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : isNested || isSelfUrl ? (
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
            }`}
          >
            {tabs
              .filter((tab) => Boolean(tab.url.trim()))
              .map((tab) => (
                <iframe
                  key={`${tab.id}-${reloadNonce}`}
                  src={tab.url}
                  title={`StarArk 内置浏览器预览 - ${tab.title}`}
                  className={tab.id === currentTabId ? 'w-full h-full border-0 bg-white block' : 'hidden'}
                  sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
                />
              ))}
          </div>
        )}
          </>
        )}
      </div>
    </div>
  )
}
