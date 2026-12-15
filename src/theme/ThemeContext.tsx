import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { getResolvedTheme, getThemeMode, setThemeMode, subscribeTheme, type ResolvedTheme, type ThemeMode } from './themeStore'

interface ThemeContextValue {
  mode: ThemeMode
  resolvedTheme: ResolvedTheme
  setMode: (mode: ThemeMode) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(subscribeTheme, getThemeMode)
  const resolvedTheme = useSyncExternalStore(subscribeTheme, getResolvedTheme)
  const value = useMemo(() => ({ mode, resolvedTheme, setMode: setThemeMode }), [mode, resolvedTheme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme must be used within ThemeProvider')
  return value
}
