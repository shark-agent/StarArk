import { useEffect, useState } from 'react'
import { Check, Copy, Cpu, FolderGit2, Info, X } from 'lucide-react'
import type { RepoItem, WorkbenchSettings } from '../types/agent'
import { inspectLocalRepo } from '../utils/desktopApi'

interface Props {
  repos: RepoItem[]
  settings: WorkbenchSettings
  threadCount: number
  onClose: () => void
  onOpenShortcuts: () => void
}

const APP_VERSION = '0.2.0'

export function AboutModal({ repos, settings, threadCount, onClose, onOpenShortcuts }: Props) {
  const [copied, setCopied] = useState(false)
  const [toolchain, setToolchain] = useState<{ git: string; node: string; cargo: string }>({
    git: '检测中…',
    node: '检测中…',
    cargo: '检测中…',
  })

  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  const platform = typeof navigator !== 'undefined' ? navigator.platform || 'Unknown' : 'Unknown'
  const enabledProviders = settings.providers.filter((p) => p.enabled)

  useEffect(() => {
    const firstRepo = repos[0]?.path
    if (!firstRepo) {
      setToolchain({ git: '未接入项目', node: '—', cargo: '—' })
      return
    }
    void inspectLocalRepo(firstRepo).then((res) => {
      const pickTool = (prefix: string) => {
        const hit = (res.tools ?? []).find((t) => t.toLowerCase().startsWith(prefix))
        return hit ? hit.slice(prefix.length).trim() : '未检测到'
      }
      setToolchain({
        git: pickTool('git:'),
        node: pickTool('node:'),
        cargo: pickTool('cargo:'),
      })
    })
  }, [repos])

  const copyDiagnostics = () => {
    const summary = [
      `StarArk v${APP_VERSION}`,
      `运行载体: ${isTauri ? 'Tauri Desktop' : 'Web Dev Workbench'}`,
      `系统平台: ${platform}`,
      `已接入项目: ${repos.length} 个`,
      `历史对话数: ${threadCount}`,
      `已启用模型供应商: ${enabledProviders.map((p) => p.name).join(', ') || '无'}`,
      `安全级别: ${settings.securityLevel}`,
      `工具链: git=${toolchain.git} | node=${toolchain.node} | cargo=${toolchain.cargo}`,
    ].join('\n')
    void navigator.clipboard?.writeText(summary)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/25 flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden fade-up"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <Info size={15} className="text-slate-700" />
            <h2 className="text-[13.5px] font-semibold text-slate-900">关于 StarArk</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭关于窗口"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={14} />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
            <div className="h-10 w-10 rounded-xl bg-[#4268E8] text-white grid place-items-center font-bold text-sm shrink-0">
              SA
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-bold text-slate-900">StarArk Workbench</span>
                <span className="rounded-full bg-slate-200/80 px-2 py-0.5 font-mono text-[10.5px] text-slate-700">
                  v{APP_VERSION}
                </span>
              </div>
              <div className="text-[11.5px] text-slate-500 mt-0.5">
                {isTauri ? 'Tauri 跨平台桌面端' : '本地 Web 开发模式'} · {platform}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11.5px]">
            <div className="rounded-xl border border-slate-200/80 p-2.5">
              <div className="flex items-center gap-1 text-slate-400 mb-1">
                <FolderGit2 size={12} />
                <span>工作区概览</span>
              </div>
              <div className="text-slate-800 font-medium">{repos.length} 个项目 · {threadCount} 条对话</div>
            </div>
            <div className="rounded-xl border border-slate-200/80 p-2.5">
              <div className="flex items-center gap-1 text-slate-400 mb-1">
                <Cpu size={12} />
                <span>模型与安全</span>
              </div>
              <div className="text-slate-800 font-medium">{enabledProviders.length} 家供应商 · {settings.securityLevel}</div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 p-3 space-y-1.5 text-[11.5px]">
            <div className="font-semibold text-slate-700">本地工具链检测</div>
            <div className="grid grid-cols-3 gap-2 font-mono text-[10.5px] text-slate-600">
              <div className="rounded bg-slate-50 px-2 py-1 truncate">git: {toolchain.git}</div>
              <div className="rounded bg-slate-50 px-2 py-1 truncate">node: {toolchain.node}</div>
              <div className="rounded bg-slate-50 px-2 py-1 truncate">cargo: {toolchain.cargo}</div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenShortcuts()
              }}
              className="text-[11.5px] text-slate-600 hover:text-slate-900 underline underline-offset-2"
            >
              查看快捷键 (Ctrl+/)
            </button>
            <button
              type="button"
              onClick={copyDiagnostics}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#4268E8] px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-[#3557D0] transition"
            >
              {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
              {copied ? '已复制诊断信息' : '复制诊断信息'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
