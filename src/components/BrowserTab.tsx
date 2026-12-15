import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Globe,
  Monitor,
  RefreshCw,
  Smartphone,
} from 'lucide-react'
import {
  controlEmbeddedBrowser,
  openNativeBrowserWindow,
  syncEmbeddedBrowser,
  type ControlledBrowserResult,
} from '../utils/desktopApi'
import { Tooltip } from './ui/Tooltip'

interface Props {
  initialUrl?: string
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

export default function BrowserTab({ initialUrl = 'https://github.com' }: Props) {
  const isTauriEnv = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  const defaultUrl = isTauriEnv ? initialUrl : 'http://localhost:3000/'

  const [urlInput, setUrlInput] = useState(defaultUrl)
  const [activeUrl, setActiveUrl] = useState(defaultUrl)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop')
  const [agentVerify, setAgentVerify] = useState<ControlledBrowserResult | null>(null)
  const [occluded, setOccluded] = useState(false)
  const [mountErr, setMountErr] = useState('')
  const hostRef = useRef<HTMLDivElement | null>(null)
  const lastNavUrlRef = useRef<string>('')

  const isNested = typeof window !== 'undefined' && window.self !== window.top
  const isSelfUrl = isSameWorkbenchOrigin(activeUrl)
  const canEmbedNative = isTauriEnv && !isNested && !isSelfUrl
  const isExternalWebOnly = !isTauriEnv && !isNested && !isSelfUrl && !isLocalhostUrl(activeUrl)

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

  const navigate = (raw: string) => {
    let clean = raw.trim()
    if (!clean) return
    if (!/^https?:\/\//i.test(clean)) clean = `https://${clean}`
    setUrlInput(clean)
    setActiveUrl(clean)
    setReloadNonce((n) => n + 1)
  }

  return (
    <div className="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col bg-slate-50">
      <div className="shrink-0 px-2.5 py-2 bg-white border-b border-slate-100 flex items-center gap-1">
        {canEmbedNative && (
          <>
            <Tooltip content="后退">
              <button
                type="button"
                onClick={() => void controlEmbeddedBrowser('back')}
                aria-label="后退"
                className="h-7 w-6 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-slate-900 grid place-items-center shrink-0"
              >
                <ArrowLeft size={12} />
              </button>
            </Tooltip>
            <Tooltip content="前进">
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
        <div className="flex-1 flex items-center gap-1.5 h-7 px-2 rounded-lg border border-slate-200 bg-[#FBFBFC] focus-within:border-slate-400 min-w-0">
          <Globe size={12} className="text-slate-400 shrink-0" />
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                navigate(urlInput)
              }
            }}
            placeholder="输入任意网址或本地端口 (如 github.com / localhost:3000)"
            className="flex-1 min-w-0 bg-transparent text-[11.5px] font-mono text-slate-700 outline-none"
          />
        </div>
        <Tooltip content="刷新页面">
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
          <Tooltip content={viewport === 'desktop' ? '切换为移动端视口 (390px)' : '切换为桌面端视口'}>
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
        <Tooltip content="在外部浏览器窗口打开">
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] hover:bg-slate-800"
                >
                  <ExternalLink size={12} /> 临时在外部窗口打开
                </button>
              </div>
            ) : occluded ? (
              <div className="text-xs text-slate-400">弹窗操作中，内嵌浏览器已暂隐…</div>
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              <ExternalLink size={13} /> 在新标签页打开
            </button>
          </div>
        ) : (
          <div
            className={`flex-1 min-h-0 bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs transition-all ${
              viewport === 'mobile' ? 'w-[390px] max-w-full' : 'w-full'
            }`}
          >
            <iframe
              key={`${activeUrl}-${reloadNonce}`}
              src={activeUrl}
              title="StarArk 内置浏览器预览"
              className="w-full h-full border-0 bg-white"
              sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
            />
          </div>
        )}
      </div>
    </div>
  )
}
