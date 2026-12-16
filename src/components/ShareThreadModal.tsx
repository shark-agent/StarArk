import { useState } from 'react'
import { Check, Copy, Download, FileJson, Share2, X } from 'lucide-react'
import type { AgentThread } from '../types/agent'
import { copyTextToClipboard, downloadThreadJson, downloadThreadMarkdown, formatThreadAsMarkdown } from '../utils/threadShare'

interface Props {
  thread: AgentThread
  onClose: () => void
}

export default function ShareThreadModal({ thread, onClose }: Props) {
  const [copied, setCopied] = useState(false)
  const markdown = formatThreadAsMarkdown(thread)

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(markdown)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/30 flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        className="w-[min(94vw,620px)] max-h-[88vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden fade-up"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Share2 size={16} className="text-blue-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 truncate">分享与导出对话 · {thread.title || '新对话'}</div>
              <div className="text-[11px] text-slate-500">
                {thread.messages.length} 条消息 · {thread.files.length} 个变更文件
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭分享弹窗"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 flex-1 overflow-y-auto bg-[#FBFBFC]">
          <div className="text-[11px] font-medium text-slate-500 mb-2">Markdown 分享摘要预览</div>
          <pre className="rounded-xl border border-slate-200 bg-white p-3.5 text-[11.5px] font-mono text-slate-700 whitespace-pre-wrap break-words max-h-[46vh] overflow-y-auto leading-relaxed">
            {markdown}
          </pre>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-white flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => downloadThreadJson(thread)}
            className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <FileJson size={13} /> 导出 JSON
          </button>
          <button
            type="button"
            onClick={() => downloadThreadMarkdown(thread)}
            className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <Download size={13} /> 下载 .md
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] inline-flex items-center gap-1.5 transition"
          >
            {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
            <span>{copied ? '已复制到剪贴板' : '复制 Markdown 分享内容'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
