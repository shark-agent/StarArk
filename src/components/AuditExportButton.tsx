import { useState } from 'react'
import { Download } from 'lucide-react'
import { downloadAuditReport, type AuditReportEntry } from '../utils/auditReport'
import { Tooltip } from './ui/Tooltip'
import { useI18n } from '../i18n'

interface Props {
  entries: readonly AuditReportEntry[]
}

export default function AuditExportButton({ entries }: Props) {
  const { t } = useI18n()
  const [error, setError] = useState('')

  const handleExport = () => {
    setError('')
    try {
      downloadAuditReport(entries)
    } catch {
      setError(t('audit.exportFailed'))
    }
  }

  return (
    <div className="flex items-center justify-end gap-3 flex-wrap">
      <span role="status" aria-live="polite" className="text-[11px] text-rose-600">{error}</span>
      <Tooltip content={entries.length === 0 ? t('audit.noEntries') : t('audit.exportTip')}>
        <button
          type="button"
          disabled={entries.length === 0}
          onClick={handleExport}
          className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Download size={13} aria-hidden="true" />
          {t('audit.exportBtn', { count: entries.length })}
        </button>
      </Tooltip>
    </div>
  )
}
