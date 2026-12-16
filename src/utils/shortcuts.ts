export type ShortcutActionId =
  | 'commandPalette'
  | 'newThread'
  | 'toggleSidebar'
  | 'toggleInspector'
  | 'openSettings'
  | 'shortcutsHelp'
  | 'find'
  | 'globalSearch'

export interface ShortcutMeta {
  id: ShortcutActionId
  label: string
  group: '全局导航' | '工作区与检索'
  defaultBinding: string
}

export const SHORTCUT_METAS: ShortcutMeta[] = [
  { id: 'commandPalette', label: '打开全局命令与搜索面板', group: '全局导航', defaultBinding: 'Mod+K' },
  { id: 'newThread', label: '在当前项目新建对话', group: '全局导航', defaultBinding: 'Mod+N' },
  { id: 'toggleSidebar', label: '展开 / 收起左侧栏', group: '全局导航', defaultBinding: 'Mod+B' },
  { id: 'toggleInspector', label: '展开 / 收起右侧 Files / Review 抽屉', group: '全局导航', defaultBinding: 'Mod+\\' },
  { id: 'openSettings', label: '打开 / 返回设置中心', group: '全局导航', defaultBinding: 'Mod+,' },
  { id: 'shortcutsHelp', label: '打开快捷键速查表', group: '全局导航', defaultBinding: 'Mod+/' },
  { id: 'find', label: '对话内查找 / 文件树内查找替换', group: '工作区与检索', defaultBinding: 'Mod+F' },
  { id: 'globalSearch', label: '跨对话全局全文搜索', group: '工作区与检索', defaultBinding: 'Mod+Shift+F' },
]

export const DEFAULT_SHORTCUTS: Record<ShortcutActionId, string> = {
  commandPalette: 'Mod+K',
  newThread: 'Mod+N',
  toggleSidebar: 'Mod+B',
  toggleInspector: 'Mod+\\',
  openSettings: 'Mod+,',
  shortcutsHelp: 'Mod+/',
  find: 'Mod+F',
  globalSearch: 'Mod+Shift+F',
}

export function getShortcutBinding(custom: Record<string, string> | undefined, id: ShortcutActionId): string {
  return custom?.[id] || DEFAULT_SHORTCUTS[id]
}

export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
}

export function formatShortcutLabel(binding: string): string {
  const isMac = isMacPlatform()
  return binding
    .split('+')
    .map((part) => {
      if (part === 'Mod') return isMac ? '⌘' : 'Ctrl'
      if (part === 'Shift') return isMac ? '⇧' : 'Shift'
      if (part === 'Alt') return isMac ? '⌥' : 'Alt'
      if (part === 'Enter') return isMac ? '↵' : 'Enter'
      return part
    })
    .join(isMac ? '' : '+')
}

export function recordShortcutFromEvent(e: KeyboardEvent): string | null {
  const k = e.key
  if (['Control', 'Meta', 'Shift', 'Alt', 'CapsLock', 'Tab', 'Escape'].includes(k)) return null
  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) parts.push('Mod')
  if (e.shiftKey) parts.push('Shift')
  if (e.altKey) parts.push('Alt')
  if (parts.length === 0) return null
  const normalizedKey = k.length === 1 ? k.toUpperCase() : k
  parts.push(normalizedKey)
  return parts.join('+')
}

export function matchesShortcut(e: KeyboardEvent, binding: string): boolean {
  if (!binding) return false
  const parts = binding.split('+')
  const needMod = parts.includes('Mod')
  const needShift = parts.includes('Shift')
  const needAlt = parts.includes('Alt')
  const keyToken = parts[parts.length - 1]
  if ((e.ctrlKey || e.metaKey) !== needMod) return false
  if (e.shiftKey !== needShift) return false
  if (e.altKey !== needAlt) return false
  const actualKey = e.key.length === 1 ? e.key.toUpperCase() : e.key
  return actualKey === keyToken
}
