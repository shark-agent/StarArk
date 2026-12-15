import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'

interface Props {
  content: string
  shortcut?: string
  side?: 'top' | 'bottom'
  delay?: number
  className?: string
  children: ReactNode
}

/**
 * Portal 固定定位悬浮提示（脱离滚动/overflow 裁剪与层叠遮挡，延迟 180ms 显示）
 */
export function Tooltip({ content, shortcut, side = 'bottom', delay = 180, className = '', children }: Props) {
  const [visible, setVisible] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; placement: 'top' | 'bottom' }>({
    top: 0,
    left: 0,
    placement: side,
  })
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const timerRef = useRef<number | null>(null)

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  useEffect(() => () => clearTimer(), [])

  if (!content) return <>{children}</>

  const updatePos = () => {
    const el = anchorRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const placement =
      side === 'top' && rect.top < 44
        ? 'bottom'
        : side === 'bottom' && window.innerHeight - rect.bottom < 44
          ? 'top'
          : side
    const left = Math.min(Math.max(rect.left + rect.width / 2, 72), window.innerWidth - 72)
    const top = placement === 'top' ? rect.top - 6 : rect.bottom + 6
    setPos({ top, left, placement })
  }

  const show = () => {
    clearTimer()
    timerRef.current = window.setTimeout(() => {
      updatePos()
      setVisible(true)
    }, delay)
  }

  const hide = () => {
    clearTimer()
    setVisible(false)
  }

  return (
    <span
      ref={anchorRef}
      className={`inline-flex items-center ${className}`}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onMouseDown={hide}
    >
      {children}
      {visible &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            role="tooltip"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              transform: pos.placement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
            }}
            className="pointer-events-none z-[9999] whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white shadow-xl ring-1 ring-white/10"
          >
            <span>{content}</span>
            {shortcut && (
              <kbd className="ml-1.5 rounded bg-white/15 px-1 py-0.5 font-mono text-[10px] text-slate-200">
                {shortcut}
              </kbd>
            )}
          </span>,
          document.body,
        )}
    </span>
  )
}
