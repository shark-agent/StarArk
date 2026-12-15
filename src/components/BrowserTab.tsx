import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ExternalLink, Globe, Monitor, RefreshCw, Smartphone } from 'lucide-react'
import type { ControlledBrowserResult } from '../utils/desktopApi'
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

export default function BrowserTab({ initialUrl = 'http://localhost:3000/' }: Props) {
  const [urlInput, setUrlInput] = useState(initialUrl)
  const [activeUrl, setActiveUrl] = useState(initialUrl)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop')
  const [agentVerify, setAgentVerify] = useState<ControlledBrowserResult | null>(null)

  useEffect(() => {
    const onVerify = (ev: Event) => {
      const detail = (ev as CustomEvent<ControlledBrowserResult>).detail
      if (detail) setAgentVerify(detail)
    }
    window.addEventListener('starark:browser-verify', onVerify)
    return () => window.removeEventListener('starark:browser-verify', onVerify)
  }, [])

  const isNested = typeof window !== 'undefined' && window.self !== window.top
  const isSelfUrl = isSameWorkbenchOrigin(activeUrl)

  const navigate = (raw: string) => {
    let clean = raw.trim()
    if (!clean) return
    if (!/^https?:\/\//i.test(clean)) clean = `http://${clean}`
    setUrlInput(clean)
    setActiveUrl(clean)
    setReloadNonce((n) => n + 1)
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-slate-50">
      <div className="shrink-0 px-2.5 py-2 bg-white border-b border-slate-100 flex items-center gap-1.5">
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
            placeholder="输入业务项目预览 URL (如 http://localhost:3000/)"
            className="flex-1 min-w-0 bg-transparent text-[11.5px] font-mono text-slate-700 outline-none"
          />
        </div>
        <Tooltip content="刷新页面">
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            aria-label="刷新预览页"
            className="h-7 w-7 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-900 grid place-items-center shrink-0"
          >
            <RefreshCw size={12} />
          </button>
        </Tooltip>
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
        <Tooltip content="在系统默认浏览器中打开（适用于 GitHub / GitLab 等登录页）">
          <button
            type="button"
            onClick={() => window.open(activeUrl, '_blank', 'noopener,noreferrer')}
            aria-label="在系统浏览器打开"
            className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 shrink-0"
          >
            <ExternalLink size={11} />
            <span className="hidden sm:inline">外部打开</span>
          </button>
        </Tooltip>
      </div>

      <div className="flex-1 min-h-0 overflow-auto p-2 flex flex-col items-center gap-2">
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
            <p className="text-[11.5px] text-slate-500 max-w-xs leading-relaxed">
              请在上方地址栏输入你正在开发的业务项目地址（不同端口），或点击下方快捷端口测试：
            </p>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {['http://localhost:3000/', 'http://localhost:5174/', 'http://localhost:8080/'].map((preset) => (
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
        ) : (
          <div
            className={`h-full bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs transition-all ${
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
      <div className="shrink-0 px-3 py-1 bg-white border-t border-slate-100 text-[10.5px] text-slate-400 flex items-center justify-between gap-2">
        <span className="truncate">用于业务项目本地预览；外部站点若禁止内嵌可点右上角「外部打开」</span>
      </div>
    </div>
  )
}
