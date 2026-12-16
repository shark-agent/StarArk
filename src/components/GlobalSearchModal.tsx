import { useEffect, useMemo, useRef, useState } from 'react'
import { FileCode2, FolderGit2, MessageSquare, Search, X } from 'lucide-react'
import type { AgentThread } from '../types/agent'
import { useI18n } from '../i18n'

interface Props {
  threads: AgentThread[]
  onSelectResult: (threadId: string, msgId?: string) => void
  onClose: () => void
}

interface SearchResult {
  key: string
  threadId: string
  threadTitle: string
  repoName: string
  msgId?: string
  kind: 'title' | 'message' | 'file' | 'evidence'
  snippet: string
  time: string
}

function makeSnippet(text: string, q: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  const idx = clean.toLowerCase().indexOf(q.toLowerCase())
  if (idx < 0) return clean.slice(0, 120)
  const start = Math.max(0, idx - 36)
  const end = Math.min(clean.length, idx + q.length + 72)
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`
}

export function GlobalSearchModal({ threads, onSelectResult, onClose }: Props) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return [] as SearchResult[]
    const out: SearchResult[] = []
    for (const th of threads) {
      if (th.archived) continue
      if (th.title.toLowerCase().includes(q)) {
        out.push({
          key: `${th.id}-title`,
          threadId: th.id,
          threadTitle: th.title || t('sidebar.newThreadTitle'),
          repoName: th.repoName,
          kind: 'title',
          snippet: th.title,
          time: th.updatedAt,
        })
      }
      for (const m of th.messages) {
        if (m.content.toLowerCase().includes(q)) {
          out.push({
            key: `${th.id}-${m.id}`,
            threadId: th.id,
            threadTitle: th.title || t('sidebar.newThreadTitle'),
            repoName: th.repoName,
            msgId: m.id,
            kind: 'message',
            snippet: makeSnippet(m.content, q),
            time: m.time || th.updatedAt,
          })
        } else if (m.editedFiles?.some((f) => f.toLowerCase().includes(q))) {
          const hit = m.editedFiles.find((f) => f.toLowerCase().includes(q)) || ''
          out.push({
            key: `${th.id}-${m.id}-file`,
            threadId: th.id,
            threadTitle: th.title || t('sidebar.newThreadTitle'),
            repoName: th.repoName,
            msgId: m.id,
            kind: 'file',
            snippet: t('search.editedFile', { file: hit }),
            time: m.time || th.updatedAt,
          })
        } else if (m.evidence?.some((ev) => `${ev.command} ${ev.snippet}`.toLowerCase().includes(q))) {
          const ev = m.evidence.find((e) => `${e.command} ${e.snippet}`.toLowerCase().includes(q))!
          out.push({
            key: `${th.id}-${m.id}-ev`,
            threadId: th.id,
            threadTitle: th.title || t('sidebar.newThreadTitle'),
            repoName: th.repoName,
            msgId: m.id,
            kind: 'evidence',
            snippet: `${ev.command}: ${makeSnippet(ev.snippet, q)}`,
            time: m.time || th.updatedAt,
          })
        }
        if (out.length >= 60) break
      }
      if (out.length >= 60) break
    }
    return out
  }, [threads, query])

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/25 flex items-start justify-center pt-16 sm:pt-20 p-4"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden fade-up"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-slate-100 px-3.5 h-11">
          <Search size={14} className="text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              if (e.key === 'Enter' && results.length > 0) {
                onSelectResult(results[0].threadId, results[0].msgId)
                onClose()
              }
            }}
            placeholder={t('search.placeholder')}
            className="flex-1 bg-transparent text-[13px] text-slate-800 placeholder:text-slate-400 outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t('search.closeAria')}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={14} />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto divide-y divide-slate-100">
          {!query.trim() ? (
            <div className="py-8 text-center text-xs text-slate-400">
              {t('search.emptyPrompt')}
            </div>
          ) : results.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              {t('search.noMatch', { query })}
            </div>
          ) : (
            results.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => {
                  onSelectResult(r.threadId, r.msgId)
                  onClose()
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-slate-50 transition space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px] shrink-0">
                      <FolderGit2 size={10} />
                      {r.repoName}
                    </span>
                    <span className="font-semibold text-slate-800 truncate">{r.threadTitle}</span>
                  </div>
                  <span className="text-[10px] text-slate-400 shrink-0">{r.time}</span>
                </div>
                <div className="flex items-start gap-1.5 text-[12px] text-slate-600">
                  {r.kind === 'file' ? (
                    <FileCode2 size={12} className="text-blue-500 mt-0.5 shrink-0" />
                  ) : (
                    <MessageSquare size={12} className="text-slate-400 mt-0.5 shrink-0" />
                  )}
                  <span className="line-clamp-2">{r.snippet}</span>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
