import { useEffect, useState } from 'react'
import { AlertCircle, ArrowRight, CheckCircle2, Download, Info, Sparkles, X } from 'lucide-react'
import type { AuditLog, NotificationItem } from '../types/agent'
import { downloadAuditReport } from '../utils/auditReport'
import { useI18n } from '../i18n'

interface Props {
  open: boolean
  onClose: () => void
  notifications: NotificationItem[]
  onMarkRead: (id: string) => void
  onMarkAllRead: () => void
  onJumpTask: (taskId: string) => void
  onFixFromAlert?: (item: NotificationItem) => void
  globalAudit: { taskNo: string; log: AuditLog }[]
}

export default function NotificationsDrawer({ open, onClose, notifications, onMarkRead, onMarkAllRead, onJumpTask, onFixFromAlert, globalAudit }: Props) {
  const { t } = useI18n()
  const [tab, setTab] = useState<'notify' | 'audit'>('notify')
  const [exported, setExported] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const icon = (k: NotificationItem['kind']) =>
    k === 'alert' ? <AlertCircle size={15} className="text-amber-500 shrink-0 mt-0.5" />
      : k === 'success' ? <CheckCircle2 size={15} className="text-emerald-600 shrink-0 mt-0.5" />
        : <Info size={15} className="text-blue-600 shrink-0 mt-0.5" />

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/15 flex justify-end" onMouseDown={onClose}>
      <div className="w-[min(94vw,400px)] h-full bg-white border-l border-slate-200 shadow-2xl flex flex-col fade-up" onMouseDown={(e) => e.stopPropagation()}>
        <div className="px-5 h-14 border-b border-slate-100 flex items-center justify-between">
          <div className="flex gap-4">
            <button onClick={() => setTab('notify')} className={`text-[13px] font-semibold pb-0.5 border-b-2 transition ${tab === 'notify' ? 'border-[#4268E8] text-[#4268E8]' : 'border-transparent text-slate-400 hover:text-slate-600'}`}>
              {t('notify.tabRealtime')}
            </button>
            <button onClick={() => setTab('audit')} className={`text-[13px] font-semibold pb-0.5 border-b-2 transition ${tab === 'audit' ? 'border-[#4268E8] text-[#4268E8]' : 'border-transparent text-slate-400 hover:text-slate-600'}`}>
              {t('notify.tabAudit')} ({globalAudit.length})
            </button>
          </div>
          <button onClick={onClose} aria-label={t('notif.closeAria')} className="p-1 rounded-lg hover:bg-slate-100 text-slate-400"><X size={16} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {tab === 'notify' ? (
            notifications.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">{t('notify.empty')}</div>
            ) : (
              <>
                <div className="flex justify-end">
                  <button onClick={onMarkAllRead} className="text-xs text-slate-900 hover:underline">{t('notify.markAllRead')}</button>
                </div>
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`w-full text-left p-3.5 rounded-xl border transition flex gap-2.5 ${n.unread ? 'bg-blue-50/50 border-blue-200' : 'bg-white border-slate-200'}`}
                  >
                    {icon(n.kind)}
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (n.unread) onMarkRead(n.id)
                          if (n.taskId) {
                            onJumpTask(n.taskId)
                            onClose()
                          }
                        }}
                        className="w-full text-left"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono text-slate-500">{n.repo}</span>
                          <span className="text-[10px] text-slate-500">{n.time}</span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900 mt-0.5">{n.title}</div>
                        <div className="text-[11px] text-slate-600 mt-1 leading-relaxed">{n.desc}</div>
                      </button>
                      {n.fixPrompt && onFixFromAlert && (
                        <button
                          type="button"
                          onClick={() => {
                            if (n.unread) onMarkRead(n.id)
                            onFixFromAlert(n)
                            onClose()
                          }}
                          className="mt-2 h-7 px-2.5 rounded-lg bg-[#4268E8] text-white text-[11px] font-medium hover:bg-[#3557D0] inline-flex items-center gap-1 transition"
                        >
                          <Sparkles size={11} /> {t('notify.autoFix')} <ArrowRight size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </>
            )
          ) : globalAudit.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">{t('notify.emptyAudit')}</div>
          ) : (
            globalAudit.map(({ taskNo, log }) => (
              <div key={`${taskNo}-${log.id}`} className="p-3 rounded-xl border border-slate-100 bg-slate-50/70 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800"><span className="font-mono text-slate-900 mr-1.5">{taskNo}</span>{log.title}</span>
                  <span className="font-mono text-[10px] text-slate-500 shrink-0">{log.time}</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">{log.desc}</div>
                <div className="text-[10px] text-slate-500 mt-0.5">{t('notif.actor', { actor: log.actor })}</div>
              </div>
            ))
          )}
        </div>

        {tab === 'audit' && (
          <div className="p-4 border-t border-slate-100 flex items-center justify-between gap-2">
            <span className="text-[11px] text-emerald-600">{exported ? t('notif.exportedCount', { count: globalAudit.length }) : t('notif.localRetention')}</span>
            <button
              disabled={globalAudit.length === 0}
              onClick={() => {
                downloadAuditReport(globalAudit)
                setExported(true)
                setTimeout(() => setExported(false), 2200)
              }}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Download size={13} /> {t('notify.exportAudit')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
