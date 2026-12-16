import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw, ShieldCheck } from 'lucide-react'
import { useI18n } from '../i18n'

function ErrorFallback({
  name,
  running,
  message,
  onRestore,
}: {
  name: string
  running: number
  message: string
  onRestore: () => void
}) {
  const { t } = useI18n()
  return (
    <div className="flex-1 min-w-0 flex items-center justify-center p-6 bg-[#FBFBFC]">
      <div className="max-w-[440px] w-full rounded-2xl border border-amber-200 bg-white p-5 shadow-sm space-y-3">
        <div className="flex items-start gap-2.5">
          <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-slate-900">
              {t('errorBoundary.title', { name })}
            </div>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              {t('errorBoundary.desc')}
            </p>
          </div>
        </div>

        {running > 0 && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11.5px] text-emerald-800 flex items-center gap-2">
            <ShieldCheck size={14} className="shrink-0 text-emerald-600" />
            <span>{t('errorBoundary.runningNotice', { count: running })}</span>
          </div>
        )}

        <pre className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-mono text-rose-700 whitespace-pre-wrap break-all max-h-32 overflow-y-auto">
          {message || t('errorBoundary.unknown')}
        </pre>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onRestore}
            className="h-8 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <RotateCcw size={12} /> {t('errorBoundary.restore')}
          </button>
        </div>
      </div>
    </div>
  )
}

interface Props {
  name: string
  runningCount?: number
  resetKey?: string
  children: ReactNode
}

interface State {
  error: Error | null
}

/**
 * Isolates frontend render failures to a single workbench pane so an in-flight
 * Agent loop in parent App state stays alive without interruption.
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary:${this.props.name}]`, error, info.componentStack)
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  render() {
    if (!this.state.error) return this.props.children

    const running = this.props.runningCount ?? 0
    return (
      <ErrorFallback
        name={this.props.name}
        running={running}
        message={this.state.error.message}
        onRestore={() => this.setState({ error: null })}
      />
    )
  }
}
