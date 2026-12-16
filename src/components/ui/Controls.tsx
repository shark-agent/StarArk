import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Command, Search } from 'lucide-react'
import { isMacPlatform } from '../../utils/shortcuts'
import { useI18n } from '../../i18n'

export function SelectMenu({
  value,
  options,
  onChange,
  placeholder,
  emptyText,
  searchable,
  searchPlaceholder,
  selectedValues,
  className = '',
}: {
  value: string
  options: { value: string; label: string; hint?: string }[]
  onChange: (v: string) => void
  placeholder?: string
  emptyText?: string
  searchable?: boolean
  searchPlaceholder?: string
  selectedValues?: string[]
  className?: string
}) {
  const { t } = useI18n()
  const resolvedPlaceholder = placeholder ?? t('ui.selectPlaceholder')
  const resolvedEmptyText = emptyText ?? t('ui.selectEmpty')
  const resolvedSearchPlaceholder = searchPlaceholder ?? t('ui.selectSearch')
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) {
      setQ('')
      return
    }
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = options.find((o) => o.value === value)
  const showSearch = searchable ?? options.length > 6
  const filtered = q.trim()
    ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()) || o.value.toLowerCase().includes(q.toLowerCase()))
    : options

  return (
    <div ref={ref} className={`relative min-w-0 ${open ? 'z-50' : ''} ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`w-full min-w-0 h-9 px-3 rounded-lg border bg-white text-xs flex items-center justify-between gap-2 transition ${
          open ? 'border-[#4268E8] ring-2 ring-[#4268E8]/15' : 'border-slate-200 hover:border-slate-300'
        } ${current ? 'text-slate-800' : 'text-slate-400'}`}
      >
        <span className="truncate">{current ? current.label : resolvedPlaceholder}</span>
        <ChevronDown size={13} className={`text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 bg-white rounded-xl border border-slate-200 shadow-xl p-1.5 z-50">
          {showSearch && options.length > 0 && (
            <div className="flex items-center gap-1.5 px-2 h-8 mb-1 rounded-lg bg-slate-50 border border-slate-200/80">
              <Search size={12} className="text-slate-400 shrink-0" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={resolvedSearchPlaceholder}
                className="flex-1 min-w-0 bg-transparent outline-none text-xs placeholder:text-slate-400"
              />
            </div>
          )}
          <div className="max-h-60 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-400">{resolvedEmptyText}</div>
            ) : (
              filtered.map((opt) => {
                const active = selectedValues ? selectedValues.includes(opt.value) : opt.value === value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value)
                      if (!selectedValues) setOpen(false)
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition ${
                      active ? 'bg-[#EEF2FF] text-[#4268E8] font-medium' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate font-mono">{opt.label}</span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {opt.hint && <span className="text-[10px] text-slate-400">{opt.hint}</span>}
                      {active && <Check size={13} className="text-[#4268E8] shrink-0" />}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-9 h-5 rounded-full relative shrink-0 transition ${checked ? 'bg-emerald-500' : 'bg-slate-300'}`}
    >
      <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  )
}

export function CheckBox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-4 h-4 rounded grid place-items-center border shrink-0 transition ${
        checked ? 'bg-[#4268E8] border-[#4268E8] text-white' : 'bg-white border-slate-300 hover:border-slate-400'
      }`}
    >
      {checked && <Check size={11} strokeWidth={3.5} />}
    </button>
  )
}

export function KbdK({ className = '' }: { className?: string }) {
  const isMac = isMacPlatform()
  return (
    <kbd className={`inline-flex items-center gap-0.5 text-[10px] text-slate-500 bg-white border border-slate-200 rounded px-1.5 py-0.5 font-sans leading-none shrink-0 ${className}`}>
      {isMac ? (
        <>
          <Command size={10} strokeWidth={2.2} />
          <span>K</span>
        </>
      ) : (
        <span>Ctrl+K</span>
      )}
    </kbd>
  )
}
