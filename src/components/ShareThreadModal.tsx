import { useState } from 'react'
import { Check, Copy, Download, FileJson, Share2, X } from 'lucide-react'
import type { AgentThread } from '../types/agent'
import { copyTextToClipboard, downloadThreadJson, downloadThreadMarkdown, formatThreadAsMarkdown } from '../utils/threadShare'
import { useI18n } from '../i18n'

interface Props {
  thread: AgentThread
  onClose: () => void
}

export default function ShareThreadModal({ thread, onClose }: Props) {
  const { t } = useI18n()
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
              <div className="text-sm font-semibold text-slate-900 truncate">{t('share.title')} · {thread.title || t('sidebar.newThreadTitle')}</div>
              <div className="text-[11px] text-slate-500">
                {t('share.stats', { msgs: thread.messages.length, files: thread.files.length })}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('share.closeAria')}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 flex-1 overflow-y-auto bg-[#FBFBFC]">
          <div className="text-[11px] font-medium text-slate-500 mb-2">{t('share.preview')}</div>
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
            <FileJson size={13} /> {t('share.exportJson')}
          </button>
          <button
            type="button"
            onClick={() => downloadThreadMarkdown(thread)}
            className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <Download size={13} /> {t('share.downloadMd')}
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] inline-flex items-center gap-1.5 transition"
          >
            {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
            <span>{copied ? t('share.copied') : t('share.copyMd')}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
