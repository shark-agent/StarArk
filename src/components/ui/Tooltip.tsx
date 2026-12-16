import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  const tooltipRef = useRef<HTMLSpanElement | null>(null)
  const timerRef = useRef<number | null>(null)
  const suppressUntilRef = useRef<number>(0)

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  useEffect(() => () => clearTimer(), [])

  useEffect(() => {
    if (!visible) return
    const onDismiss = () => {
      clearTimer()
      setVisible(false)
    }
    window.addEventListener('pointerdown', onDismiss, true)
    window.addEventListener('keydown', onDismiss, true)
    window.addEventListener('blur', onDismiss)
    return () => {
      window.removeEventListener('pointerdown', onDismiss, true)
      window.removeEventListener('keydown', onDismiss, true)
      window.removeEventListener('blur', onDismiss)
    }
  }, [visible])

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
    const left = Math.min(Math.max(rect.left + rect.width / 2, 8), window.innerWidth - 8)
    const top = placement === 'top' ? rect.top - 6 : rect.bottom + 6
    setPos({ top, left, placement })
  }

  useLayoutEffect(() => {
    if (!visible) return
    const anchor = anchorRef.current
    const tip = tooltipRef.current
    if (!anchor || !tip) return
    const rect = anchor.getBoundingClientRect()
    const tipRect = tip.getBoundingClientRect()
    const halfW = tipRect.width / 2
    const minLeft = 8 + halfW
    const maxLeft = Math.max(minLeft, window.innerWidth - 8 - halfW)
    const clampedLeft = Math.min(Math.max(rect.left + rect.width / 2, minLeft), maxLeft)
    setPos((prev) => (Math.abs(prev.left - clampedLeft) < 0.5 ? prev : { ...prev, left: clampedLeft }))
  }, [visible, content, shortcut])

  const show = () => {
    if (Date.now() < suppressUntilRef.current) return
    clearTimer()
    timerRef.current = window.setTimeout(() => {
      if (Date.now() < suppressUntilRef.current) return
      updatePos()
      setVisible(true)
    }, delay)
  }

  const hide = () => {
    clearTimer()
    setVisible(false)
  }

  const dismissByInteract = () => {
    suppressUntilRef.current = Date.now() + 450
    hide()
  }

  return (
    <span
      ref={anchorRef}
      className={`inline-flex items-center ${className}`}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onPointerDown={dismissByInteract}
      onMouseDown={dismissByInteract}
      onClick={dismissByInteract}
    >
      {children}
      {visible &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            ref={tooltipRef}
            role="tooltip"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              transform: pos.placement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
            }}
            className="pointer-events-none z-[9999] max-w-[calc(100vw-16px)] truncate whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white shadow-xl ring-1 ring-white/10"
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
