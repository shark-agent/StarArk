import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw, ShieldCheck } from 'lucide-react'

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
      <div className="flex-1 min-w-0 flex items-center justify-center p-6 bg-[#FBFBFC]">
        <div className="max-w-[440px] w-full rounded-2xl border border-amber-200 bg-white p-5 shadow-sm space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-900">
                {this.props.name} 视图渲染异常已安全隔离
              </div>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                工作台主框架与正在执行的 Agent 任务循环未受影响，可在恢复视图后继续查看进度。
              </p>
            </div>
          </div>

          {running > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11.5px] text-emerald-800 flex items-center gap-2">
              <ShieldCheck size={14} className="shrink-0 text-emerald-600" />
              <span>当前仍有 {running} 个 Agent 任务正在后台安全运行并自动保存断点</span>
            </div>
          )}

          <pre className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-mono text-rose-700 whitespace-pre-wrap break-all max-h-32 overflow-y-auto">
            {this.state.error.message || '未知前端渲染错误'}
          </pre>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="h-8 px-3.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <RotateCcw size={12} /> 恢复视图
            </button>
          </div>
        </div>
      </div>
    )
  }
}
