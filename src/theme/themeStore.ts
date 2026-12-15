export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'starark.themeMode'
const isThemeMode = (value: unknown): value is ThemeMode =>
  value === 'light' || value === 'dark' || value === 'system'

// One source of truth for preference, OS subscription, persistence and root styles.
let mode: ThemeMode = 'system'
let resolvedTheme: ResolvedTheme = 'light'
let initialized = false
let media: MediaQueryList | undefined
const listeners = new Set<() => void>()

function applyTheme() {
  resolvedTheme = mode === 'system' ? (media?.matches ? 'dark' : 'light') : mode
  document.documentElement.classList.toggle('dark', resolvedTheme === 'dark')
  document.documentElement.style.colorScheme = resolvedTheme
  document.documentElement.dataset.theme = resolvedTheme
  listeners.forEach((listener) => listener())
}

export function initializeTheme() {
  if (initialized) return
  initialized = true
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (isThemeMode(saved)) mode = saved
  } catch {
    // Restricted storage must not prevent the application from starting.
  }
  if (typeof window.matchMedia === 'function') {
    media = window.matchMedia('(prefers-color-scheme: dark)')
  }
  applyTheme()
}

export function setThemeMode(next: ThemeMode) {
  initializeTheme()
  if (!isThemeMode(next)) return
  mode = next
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next)
  } catch {
    // Keep the in-memory preference usable when storage is unavailable.
  }
  applyTheme()
}

const onSystemChange = () => { if (mode === 'system') applyTheme() }
const onStorage = (event: StorageEvent) => {
  if (event.key !== THEME_STORAGE_KEY && event.key !== null) return
  mode = isThemeMode(event.newValue) ? event.newValue : 'system'
  applyTheme()
}

export function subscribeTheme(listener: () => void) {
  initializeTheme()
  listeners.add(listener)
  if (listeners.size === 1) {
    if (media?.addEventListener) media.addEventListener('change', onSystemChange)
    else media?.addListener(onSystemChange)
    window.addEventListener('storage', onStorage)
    // Recheck OS appearance after any interval without subscribers.
    applyTheme()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      if (media?.removeEventListener) media.removeEventListener('change', onSystemChange)
      else media?.removeListener(onSystemChange)
      window.removeEventListener('storage', onStorage)
    }
  }
}

export const getThemeMode = () => mode
export const getResolvedTheme = () => resolvedTheme
