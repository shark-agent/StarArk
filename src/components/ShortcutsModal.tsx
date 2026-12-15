import { Keyboard, Settings, X } from 'lucide-react'
import { SHORTCUT_METAS, formatShortcutLabel, getShortcutBinding } from '../utils/shortcuts'

interface Props {
  shortcuts?: Record<string, string>
  onClose: () => void
  onOpenSettingsShortcuts?: () => void
}

export function ShortcutsModal({ shortcuts, onClose, onOpenSettingsShortcuts }: Props) {
  const navItems = SHORTCUT_METAS.filter((m) => m.group === '全局导航')
  const editorItems = [
    ...SHORTCUT_METAS.filter((m) => m.group === '工作区与检索'),
    { id: 'save' as const, label: '保存文件树中当前编辑的文件', defaultBinding: 'Mod+S' },
    { id: 'send' as const, label: '发送消息（Shift+Enter 换行）', defaultBinding: 'Enter' },
    { id: 'esc' as const, label: '关闭弹窗、查找栏或返回对话', defaultBinding: 'Esc' },
  ]

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/25 flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden fade-up"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <Keyboard size={15} className="text-slate-700" />
            <h2 className="text-[13.5px] font-semibold text-slate-900">键盘快捷键速查表</h2>
          </div>
          <div className="flex items-center gap-1">
            {onOpenSettingsShortcuts && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenSettingsShortcuts()
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <Settings size={11} /> 自定义
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭快捷键窗口"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4 max-h-[70vh] overflow-y-auto">
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">全局导航</div>
            <div className="rounded-xl border border-slate-200/80 divide-y divide-slate-100 bg-slate-50/40">
              {navItems.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                  <span className="text-slate-700">{item.label}</span>
                  <kbd className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10.5px] font-medium text-slate-700">
                    {formatShortcutLabel(getShortcutBinding(shortcuts, item.id))}
                  </kbd>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">对话与代码编辑</div>
            <div className="rounded-xl border border-slate-200/80 divide-y divide-slate-100 bg-slate-50/40">
              {editorItems.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                  <span className="text-slate-700">{item.label}</span>
                  <kbd className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10.5px] font-medium text-slate-700">
                    {item.id === 'find'
                      ? formatShortcutLabel(getShortcutBinding(shortcuts, 'find'))
                      : formatShortcutLabel(item.defaultBinding)}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
