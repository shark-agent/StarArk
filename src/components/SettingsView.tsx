import { useState } from 'react'
import { AlertCircle, ArrowLeft, Check, Cpu, Eye, EyeOff, FolderGit2, FolderPlus, Keyboard, Laptop, Plus, RefreshCw, RotateCcw, ShieldAlert, Sparkles, X } from 'lucide-react'
import type { ModelProvider, ModelStrength, ProviderKind, RepoItem, SecurityLevel, Skill, StageRoute, WorkbenchSettings } from '../types/agent'
import { fetchProviderModelsRemote, providerKind } from '../utils/desktopApi'
import { applyRuleCleanup, auditSkillsAndRules } from '../utils/ruleAudit'
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_METAS,
  formatShortcutLabel,
  getShortcutBinding,
  recordShortcutFromEvent,
  type ShortcutActionId,
} from '../utils/shortcuts'
import { SelectMenu, Switch } from './ui/Controls'
import { Tooltip } from './ui/Tooltip'

interface Props {
  settings: WorkbenchSettings
  skills?: Skill[]
  savedAt: string
  onSaveNow: () => boolean
  onResetAll: () => void
  onChange: (patch: Partial<WorkbenchSettings> | ((prev: WorkbenchSettings) => Partial<WorkbenchSettings>)) => void
  onUpdateSkills?: (next: Skill[]) => void
  repos: RepoItem[]
  onRemoveRepo: (id: string) => void
  onOpenOnboarding: () => void
  onClose: () => void
}

const tabs = [
  { id: 'model', label: '模型与引擎', icon: Cpu },
  { id: 'repo', label: '仓库与沙箱', icon: FolderGit2 },
  { id: 'security', label: '权限与安全红线', icon: ShieldAlert },
  { id: 'desktop', label: '桌面端与偏好', icon: Laptop },
  { id: 'shortcuts', label: '快捷键', icon: Keyboard },
] as const

type TabId = (typeof tabs)[number]['id']
type RouteKey = keyof WorkbenchSettings['routes']

const stages: { key: RouteKey; title: string; desc: string }[] = [
  { key: 'fast', title: '1. 日志检索与定位', desc: '拉取报错栈、快速定位受影响源码文件' },
  { key: 'coding', title: '2. 补丁生成与多文件重构', desc: '编写修复代码、补充回归测试与重构调用点' },
  { key: 'review', title: '3. Diff 审查与边界校验', desc: '扫描并发竞态、内存泄漏与潜在破坏性变更' },
]

const strengths: { v: ModelStrength; label: string; tip: string }[] = [
  { v: 'low', label: '低', tip: '极速低开销' },
  { v: 'medium', label: '中', tip: '日常均衡' },
  { v: 'high', label: '高', tip: '深度推理' },
  { v: 'max', label: '极高', tip: '最大思考预算' },
]

type StatusEntry = { state: 'idle' | 'loading' | 'ok' | 'error'; msg?: string }

function validateProviderInput(p: ModelProvider): string | null {
  if (!/^https?:\/\/.+/i.test(p.baseUrl.trim())) return 'Base URL 格式无效（需以 http:// 或 https:// 开头）'
  if (!p.isLocal && !p.apiKey.trim()) return '请先填写 API Key'
  return null
}

export default function SettingsView({ settings, skills = [], savedAt, onSaveNow, onResetAll, onChange, onUpdateSkills, repos, onRemoveRepo, onOpenOnboarding, onClose }: Props) {
  const [tab, setTab] = useState<TabId>('model')
  const [justSaved, setJustSaved] = useState(false)
  const [selectedPid, setSelectedPid] = useState<string>(settings.providers[0]?.id ?? '')
  const [showKey, setShowKey] = useState<Record<string, boolean>>({})
  const [pingMap, setPingMap] = useState<Record<string, StatusEntry>>({})
  const [fetchMap, setFetchMap] = useState<Record<string, StatusEntry>>({})
  const [newModelId, setNewModelId] = useState('')
  const [modelErr, setModelErr] = useState('')
  const [addingProvider, setAddingProvider] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customKind, setCustomKind] = useState<ProviderKind>('openai')
  const [customUrl, setCustomUrl] = useState('')
  const [customKey, setCustomKey] = useState('')
  const [providerErr, setProviderErr] = useState('')
  const [newPath, setNewPath] = useState('')
  const [pathErr, setPathErr] = useState('')
  const [ruleSweepNote, setRuleSweepNote] = useState('')
  const [selectedFindingIds, setSelectedFindingIds] = useState<string[] | null>(null)
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null)
  const [shortcutErr, setShortcutErr] = useState('')

  const ruleAudit = auditSkillsAndRules(skills, settings.defaultTestCmd)
  const activeFindingIds = selectedFindingIds ?? ruleAudit.findings.map((f) => f.id)

  const enabledProviders = settings.providers.filter((p) => p.enabled)
  const activeProvider = settings.providers.find((p) => p.id === selectedPid) ?? settings.providers[0]

  const patchProvider = (id: string, fn: (p: ModelProvider) => ModelProvider) => {
    onChange((prev) => ({ providers: prev.providers.map((p) => (p.id === id ? fn(p) : p)) }))
  }

  const updateRoute = (key: RouteKey, patch: Partial<StageRoute>) => {
    onChange((prev) => ({
      routes: {
        ...prev.routes,
        [key]: { ...prev.routes[key], ...patch },
      },
    }))
  }

  const switchRouteProvider = (key: RouteKey, providerId: string) => {
    const prov = settings.providers.find((p) => p.id === providerId)
    updateRoute(key, { providerId, model: prov?.models[0] ?? '' })
  }

  const testProvider = async (p: ModelProvider) => {
    const err = validateProviderInput(p)
    if (err) {
      setPingMap((m) => ({ ...m, [p.id]: { state: 'error', msg: err } }))
      return
    }
    setPingMap((m) => ({ ...m, [p.id]: { state: 'loading', msg: '请求中…' } }))
    const kind = providerKind(p.id, p.baseUrl, p.kind)
    const res = await fetchProviderModelsRemote(kind, p.baseUrl, p.apiKey)
    if (!res.ok) {
      setPingMap((m) => ({ ...m, [p.id]: { state: 'error', msg: res.message } }))
      return
    }
    setPingMap((m) => ({ ...m, [p.id]: { state: 'ok', msg: `连通正常 (${res.latencyMs}ms)` } }))
  }

  const fetchProviderModels = async (p: ModelProvider) => {
    const err = validateProviderInput(p)
    if (err) {
      setFetchMap((m) => ({ ...m, [p.id]: { state: 'error', msg: err } }))
      return
    }
    setFetchMap((m) => ({ ...m, [p.id]: { state: 'loading', msg: '拉取中…' } }))
    const kind = providerKind(p.id, p.baseUrl, p.kind)
    const res = await fetchProviderModelsRemote(kind, p.baseUrl, p.apiKey)
    if (!res.ok) {
      setFetchMap((m) => ({ ...m, [p.id]: { state: 'error', msg: res.message } }))
      return
    }
    if (res.models.length === 0) {
      setFetchMap((m) => ({ ...m, [p.id]: { state: 'error', msg: `HTTP ${res.status}：接口返回 0 个模型` } }))
      return
    }
    const added = res.models.filter((m) => !(p.fetchedModels ?? []).includes(m))
    patchProvider(p.id, (x) => ({
      ...x,
      fetchedModels: res.models,
    }))
    setFetchMap((m) => ({
      ...m,
      [p.id]: { state: 'ok', msg: `${res.message}${added.length > 0 ? `（含 ${added.length} 个新发现，请在下方下拉选择）` : '，请在下方下拉选择'}` },
    }))
  }

  const toggleFetchedModel = (p: ModelProvider, modelId: string) => {
    const exists = p.models.includes(modelId)
    patchProvider(p.id, (x) => ({
      ...x,
      models: exists ? x.models.filter((m) => m !== modelId) : [...x.models, modelId],
    }))
  }

  const addAllFetched = (p: ModelProvider) => {
    const fetched = p.fetchedModels ?? []
    if (fetched.length === 0) return
    patchProvider(p.id, (x) => ({
      ...x,
      models: Array.from(new Set([...x.models, ...fetched])),
    }))
  }

  const addModel = () => {
    const m = newModelId.trim()
    if (!m || !activeProvider) {
      setModelErr('请输入模型 ID 后再添加')
      return
    }
    if (activeProvider.models.includes(m)) {
      setModelErr(`模型「${m}」已存在于当前列表中`)
      return
    }
    setModelErr('')
    patchProvider(activeProvider.id, (p) => ({ ...p, models: [...p.models, m] }))
    setNewModelId('')
  }

  const createCustomProvider = (autoFetch: boolean) => {
    const name = customName.trim()
    const url = customUrl.trim()
    if (!name) {
      setProviderErr('请填写供应商名称')
      return
    }
    if (!/^https?:\/\/.+/i.test(url)) {
      setProviderErr('Base URL 必须以 http:// 或 https:// 开头')
      return
    }
    setProviderErr('')
    const id = `p-${Date.now()}`
    const vendorMap: Record<ProviderKind, string> = {
      openai: 'OpenAI 兼容接口',
      anthropic: 'Anthropic 协议',
      gemini: 'Gemini 协议',
      ollama: 'Ollama 本地协议',
    }
    const next: ModelProvider = {
      id,
      name,
      vendor: vendorMap[customKind],
      kind: customKind,
      enabled: true,
      baseUrl: url,
      apiKey: customKey.trim(),
      models: [],
      fetchedModels: [],
      isLocal: customKind === 'ollama',
    }
    onChange({ providers: [...settings.providers, next] })
    setSelectedPid(id)
    setAddingProvider(false)
    setCustomName('')
    setCustomUrl('')
    setCustomKey('')
    if (autoFetch && (next.isLocal || next.apiKey)) {
      void fetchProviderModels(next)
    }
  }

  const addProtected = () => {
    const p = newPath.trim()
    if (!p) {
      setPathErr('请输入路径匹配规则')
      return
    }
    if (settings.protectedPaths.includes(p)) {
      setPathErr(`规则「${p}」已存在`)
      return
    }
    setPathErr('')
    onChange({ protectedPaths: [...settings.protectedPaths, p] })
    setNewPath('')
  }

  const activePing = activeProvider ? pingMap[activeProvider.id] : undefined
  const activeFetch = activeProvider ? fetchMap[activeProvider.id] : undefined

  return (
    <main className="flex-1 min-w-0 overflow-y-auto bg-white">
      <div className="max-w-[980px] mx-auto px-4 sm:px-8 pb-24 fade-up">
        <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-100 -mx-4 sm:-mx-8 px-4 sm:px-8 pt-5 sm:pt-6 pb-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Tooltip content="返回对话主界面" shortcut="Esc">
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
                >
                  <ArrowLeft size={13} /> 返回对话
                </button>
              </Tooltip>
              <h1 className="text-[20px] font-bold text-slate-900">设置中心</h1>
            </div>
            <p className="mt-1 text-xs text-slate-500">管理多家模型供应商与模型库、按任务阶段配置推理强度，以及沙箱与安全红线</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {savedAt && <span className="text-[11px] text-emerald-600 font-mono">{justSaved ? '✓ 已写入本地磁盘' : `已保存至本地 · ${savedAt}`}</span>}
            <button
              onClick={() => {
                setPingMap({})
                setFetchMap({})
                setModelErr('')
                setProviderErr('')
                onResetAll()
              }}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-50"
            >
              恢复默认
            </button>
            <button
              onClick={() => {
                onSaveNow()
                setJustSaved(true)
                window.setTimeout(() => setJustSaved(false), 1800)
              }}
              className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] flex items-center gap-1 shadow-xs transition"
            >
              <Check size={13} /> 保存配置
            </button>
          </div>
        </div>

        <div className="mt-6 flex flex-col md:flex-row gap-5 md:gap-6 items-start">
          <nav className="w-full md:w-44 shrink-0 flex md:flex-col gap-1 overflow-x-auto pb-1 md:pb-0">
            {tabs.map((t) => {
              const Ic = t.icon
              const active = tab === t.id
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`whitespace-nowrap shrink-0 md:w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] transition text-left ${
                    active ? 'bg-[#EEF2FF] text-[#4268E8] font-semibold' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Ic size={15} /> {t.label}
                </button>
              )
            })}
          </nav>

          <div className="flex-1 min-w-0 space-y-5">
            {tab === 'model' && (
              <>
                <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3.5">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">多节点模型路由与推理强度</h2>
                    <div className="my-3 rounded-lg border border-slate-200 p-3 space-y-3 text-xs">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={settings.collaboration?.enabled ?? false} onChange={(e) => onChange({ collaboration: { concurrency: 3, shardSize: 8, timeoutMs: 45000, maxRetries: 1, ...settings.collaboration, enabled: e.target.checked } })} />
                        启用受控主从协作（只读检索；主控独占写入和最终决策）
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        {([
                          ['concurrency', '并发 Worker 数', 1, 8, 3],
                          ['shardSize', '每分片文件数', 1, 20, 8],
                          ['timeoutMs', '单次超时（毫秒）', 1000, 300000, 45000],
                          ['maxRetries', '最大重试次数', 0, 3, 1],
                        ] as const).map(([key, label, min, max, fallback]) => (
                          <label key={key} className="space-y-1">
                            <span>{label}</span>
                            <input type="number" min={min} max={max} value={settings.collaboration?.[key] ?? fallback} className="block w-full rounded border border-slate-200 px-2 py-1" onChange={(e) => onChange({ collaboration: { enabled: false, concurrency: 3, shardSize: 8, timeoutMs: 45000, maxRetries: 1, ...settings.collaboration, [key]: Math.max(min, Math.min(max, Number(e.target.value) || min)) } })} />
                          </label>
                        ))}
                      </div>
                      <p className="text-slate-500">仅向 Worker 提供授权分片的本轮缓存，不开放写入/命令工具。失败分片标记为未确认并交主控串行补查；不承诺跨文件原子快照。</p>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">为不同执行阶段分别指定供应商、模型与推理强度（低/中/高/极高）</p>
                  </div>

                  {enabledProviders.length === 0 ? (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex items-center gap-2">
                      <AlertCircle size={14} /> 当前未启用任何模型供应商，请先在下方至少启用一个供应商。
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {stages.map((st) => {
                        const route = settings.routes[st.key]
                        const prov = enabledProviders.find((p) => p.id === route.providerId) ?? enabledProviders[0]
                        const provModels = prov?.models ?? []
                        const curStrengthTip = strengths.find((s) => s.v === route.strength)?.tip
                        return (
                          <div key={st.key} className="rounded-xl border border-slate-200 bg-[#FBFBFC] p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-semibold text-slate-900">{st.title}</div>
                                <div className="text-[11px] text-slate-500">{st.desc}</div>
                              </div>
                              <span className="text-[11px] text-slate-500 font-mono">强度：{curStrengthTip}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <SelectMenu
                                className="w-full sm:w-[136px] shrink-0"
                                value={prov.id}
                                options={enabledProviders.map((p) => ({ value: p.id, label: p.name }))}
                                onChange={(pid) => switchRouteProvider(st.key, pid)}
                              />
                              <SelectMenu
                                className="flex-1 min-w-[160px]"
                                value={provModels.includes(route.model) ? route.model : ''}
                                options={provModels.map((m) => ({ value: m, label: m }))}
                                placeholder={provModels.length === 0 ? '请先在下方拉取并选择模型' : '请选择模型...'}
                                emptyText="该供应商尚未添加模型，请先在下方拉取并从下拉框选择"
                                onChange={(m) => updateRoute(st.key, { model: m })}
                              />
                              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 gap-0.5 shrink-0">
                                {strengths.map((s) => (
                                  <Tooltip key={s.v} content={s.tip}>
                                    <button
                                      type="button"
                                      onClick={() => updateRoute(st.key, { strength: s.v })}
                                      className={`px-2.5 h-7 rounded-md text-[11px] whitespace-nowrap shrink-0 transition ${
                                        route.strength === s.v ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-500 hover:text-slate-700'
                                      }`}
                                    >
                                      {s.label}
                                    </button>
                                  </Tooltip>
                                ))}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  <div className="rounded-lg border border-slate-200 bg-[#FBFBFC] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">备用降级路由（Fallback）</div>
                        <div className="text-[11px] text-slate-500">主力模型触发 429 限流或超时重试失败时，自动切换至该备用模型无缝接管</div>
                      </div>
                      {settings.fallbackRoute?.providerId && (
                        <button
                          type="button"
                          onClick={() => onChange({ fallbackRoute: undefined })}
                          className="text-[11px] text-slate-400 hover:text-rose-600"
                        >
                          清除
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <SelectMenu
                        value={settings.fallbackRoute?.providerId ?? ''}
                        options={[
                          { value: '', label: '未启用备用路由' },
                          ...enabledProviders.map((p) => ({ value: p.id, label: p.name })),
                        ]}
                        onChange={(pid) => {
                          if (!pid) {
                            onChange({ fallbackRoute: undefined })
                            return
                          }
                          const p = enabledProviders.find((x) => x.id === pid)
                          onChange({
                            fallbackRoute: {
                              providerId: pid,
                              model: p?.models[0] ?? '',
                              strength: 'medium',
                            },
                          })
                        }}
                      />
                      <SelectMenu
                        value={settings.fallbackRoute?.model ?? ''}
                        options={(
                          enabledProviders.find((x) => x.id === settings.fallbackRoute?.providerId)?.models ?? []
                        ).map((m) => ({ value: m, label: m }))}
                        placeholder="选择备用模型..."
                        emptyText="请先选择启用了模型的供应商"
                        onChange={(m) =>
                          settings.fallbackRoute?.providerId &&
                          onChange({
                            fallbackRoute: {
                              providerId: settings.fallbackRoute.providerId,
                              model: m,
                              strength: settings.fallbackRoute.strength ?? 'medium',
                            },
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-[#FBFBFC] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900">代码冲突 AI 智能融合路由（自动合并）</div>
                        <div className="text-[11px] text-slate-500">三方自动合并遇到重叠冲突时调用该模型进行语义融合（未指定时默认跟随「2. 补丁生成与多文件重构」模型）</div>
                      </div>
                      {settings.mergeRoute?.providerId && (
                        <button
                          type="button"
                          onClick={() => onChange({ mergeRoute: undefined })}
                          className="text-[11px] text-slate-400 hover:text-rose-600 whitespace-nowrap shrink-0"
                        >
                          清除
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <SelectMenu
                        value={settings.mergeRoute?.providerId ?? ''}
                        options={[
                          { value: '', label: '默认跟随编码阶段模型' },
                          ...enabledProviders.map((p) => ({ value: p.id, label: p.name })),
                        ]}
                        onChange={(pid) => {
                          if (!pid) {
                            onChange({ mergeRoute: undefined })
                            return
                          }
                          const p = enabledProviders.find((x) => x.id === pid)
                          onChange({
                            mergeRoute: {
                              providerId: pid,
                              model: p?.models[0] ?? '',
                              strength: settings.mergeRoute?.strength ?? 'medium',
                            },
                          })
                        }}
                      />
                      <SelectMenu
                        value={settings.mergeRoute?.model ?? ''}
                        options={(
                          enabledProviders.find((x) => x.id === settings.mergeRoute?.providerId)?.models ?? []
                        ).map((m) => ({ value: m, label: m }))}
                        placeholder={settings.mergeRoute?.providerId ? '选择融合模型...' : '当前跟随编码阶段模型'}
                        emptyText="请先选择启用了模型的供应商"
                        onChange={(m) =>
                          settings.mergeRoute?.providerId &&
                          onChange({
                            mergeRoute: {
                              providerId: settings.mergeRoute.providerId,
                              model: m,
                              strength: settings.mergeRoute.strength ?? 'medium',
                            },
                          })
                        }
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                    <div>
                      <div className="text-xs font-semibold text-slate-800">离线或限流时自动切换本地 Ollama 兜底</div>
                      <div className="text-[11px] text-slate-500">断网、涉密仓库或上游 API 限流时自动回退本地模型</div>
                    </div>
                    <Switch checked={settings.localFallback} onChange={(v) => onChange({ localFallback: v })} label="离线或限流自动切换本地模型" />
                  </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white">
                  <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 rounded-t-xl">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-slate-900">供应商与模型库管理</h2>
                      <p className="text-xs text-slate-500 mt-0.5">点击左侧任意供应商配置 API Key、Base URL 与该供应商下的可用模型</p>
                    </div>
                    <button onClick={() => { setAddingProvider((v) => !v); setProviderErr('') }} className="h-8 px-3 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition">
                      <Plus size={13} className="shrink-0" /> 新增供应商
                    </button>
                  </div>

                  {addingProvider && (
                    <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-3 fade-up">
                      <div className="text-xs font-semibold text-slate-900">新增自定义供应商（添加后先拉取模型列表，再下拉选择）</div>
                      <div className="grid grid-cols-2 gap-3">
                        <input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="供应商名称（如 openuse / OpenRouter）" className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-slate-400" />
                        <SelectMenu
                          value={customKind}
                          options={[
                            { value: 'openai', label: 'OpenAI 兼容 (/models 或 /v1/models)' },
                            { value: 'anthropic', label: 'Anthropic 兼容 (/v1/models)' },
                            { value: 'gemini', label: 'Google Gemini (/v1beta/models)' },
                            { value: 'ollama', label: 'Ollama 本地 (/api/tags)' },
                          ]}
                          onChange={(v) => setCustomKind(v as ProviderKind)}
                        />
                        <input value={customUrl} onChange={(e) => setCustomUrl(e.target.value)} placeholder="Base URL（如 https://openuse.work 或 .../v1）" className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-slate-400" />
                        <input value={customKey} onChange={(e) => setCustomKey(e.target.value)} placeholder="API Key（本地 Ollama 可留空）" className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-slate-400" />
                      </div>
                      {providerErr && <div className="text-xs text-rose-600 flex items-center gap-1.5"><AlertCircle size={13} /> {providerErr}</div>}
                      <div className="flex justify-end gap-2">
                        <button onClick={() => setAddingProvider(false)} className="h-8 px-3 rounded-md border border-slate-200 bg-white text-xs text-slate-600">取消</button>
                        <button onClick={() => createCustomProvider(false)} className="h-8 px-3 rounded-md border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-100">仅保存</button>
                        <button onClick={() => createCustomProvider(true)} className="h-8 px-3.5 rounded-md bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] transition">保存并拉取模型</button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col lg:flex-row min-h-[290px]">
                    <div className="w-full lg:w-44 xl:w-48 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-100 bg-[#FBFBFC] p-2.5 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-x-visible lg:rounded-bl-xl">
                      {settings.providers.map((p) => {
                        const sel = p.id === activeProvider?.id
                        return (
                          <button
                            key={p.id}
                            onClick={() => { setSelectedPid(p.id); setNewModelId(''); setModelErr('') }}
                            className={`shrink-0 lg:shrink lg:w-full text-left px-3 py-2 rounded-lg border transition flex items-center justify-between gap-2 ${
                              sel ? 'bg-white border-[#4268E8] ring-1 ring-[#4268E8]/20 shadow-sm' : 'border-transparent hover:bg-slate-100/80'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${p.enabled ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                                <span className={`text-xs truncate ${sel ? 'font-semibold text-slate-900' : 'font-medium text-slate-700'}`}>{p.name}</span>
                              </div>
                              <div className="text-[10px] text-slate-400 pl-3 whitespace-nowrap">{p.models.length} 个模型</div>
                            </div>
                          </button>
                        )
                      })}
                    </div>

                    {activeProvider && (
                      <div className="flex-1 min-w-0 p-4 sm:p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="text-sm font-semibold text-slate-900">{activeProvider.name}</h3>
                              <span className="text-[11px] text-slate-400">{activeProvider.vendor}</span>
                            </div>
                            {activePing?.state === 'error' && (
                              <div className="text-[11px] text-rose-600 mt-1 flex items-center gap-1"><AlertCircle size={11} className="shrink-0" /> {activePing.msg}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <button onClick={() => void testProvider(activeProvider)} className="h-7 px-2.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap shrink-0">
                              {activePing?.state === 'ok' && <Check size={11} className="text-emerald-600" />}
                              {activePing?.state === 'error' && <AlertCircle size={11} className="text-rose-500" />}
                              {activePing?.state === 'loading' ? '测试中…' : activePing?.state === 'ok' ? activePing.msg : activePing?.state === 'error' ? '测试失败' : '测试连通性'}
                            </button>
                            <Switch checked={activeProvider.enabled} onChange={(v) => patchProvider(activeProvider.id, (x) => ({ ...x, enabled: v }))} label={`启用 ${activeProvider.name}`} />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <label className="block min-w-0">
                            <span className="text-[11px] text-slate-500">API Base URL</span>
                            <input
                              value={activeProvider.baseUrl}
                              onChange={(e) => patchProvider(activeProvider.id, (x) => ({ ...x, baseUrl: e.target.value }))}
                              className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400"
                            />
                          </label>
                          <label className="block min-w-0">
                            <span className="text-[11px] text-slate-500">{activeProvider.isLocal ? '本地连接模式' : 'API Key（系统钥匙串加密）'}</span>
                            <div className="mt-1 flex items-center h-8 px-2.5 rounded-lg border border-slate-200 focus-within:border-slate-400">
                              <input
                                type={showKey[activeProvider.id] || activeProvider.isLocal ? 'text' : 'password'}
                                disabled={activeProvider.isLocal}
                                value={activeProvider.apiKey}
                                placeholder="粘贴该供应商的 API Key..."
                                onChange={(e) => patchProvider(activeProvider.id, (x) => ({ ...x, apiKey: e.target.value }))}
                                className="flex-1 min-w-0 bg-transparent outline-none text-xs font-mono disabled:text-slate-400"
                              />
                              {!activeProvider.isLocal && (
                                <button type="button" onClick={() => setShowKey((s) => ({ ...s, [activeProvider.id]: !s[activeProvider.id] }))} className="text-slate-400 hover:text-slate-600 ml-1 shrink-0">
                                  {showKey[activeProvider.id] ? <EyeOff size={13} /> : <Eye size={13} />}
                                </button>
                              )}
                            </div>
                          </label>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <label className="block min-w-0">
                            <span className="text-[11px] text-slate-500">输入参考单价 (每百万 Tokens，可选)</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="默认按模型自动估算"
                              value={activeProvider.priceInPerM ?? ''}
                              onChange={(e) => {
                                const val = e.target.value === '' ? undefined : Number(e.target.value)
                                patchProvider(activeProvider.id, (x) => ({ ...x, priceInPerM: Number.isFinite(val) ? val : undefined }))
                              }}
                              className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400"
                            />
                          </label>
                          <label className="block min-w-0">
                            <span className="text-[11px] text-slate-500">输出参考单价 (每百万 Tokens，可选)</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="默认按模型自动估算"
                              value={activeProvider.priceOutPerM ?? ''}
                              onChange={(e) => {
                                const val = e.target.value === '' ? undefined : Number(e.target.value)
                                patchProvider(activeProvider.id, (x) => ({ ...x, priceOutPerM: Number.isFinite(val) ? val : undefined }))
                              }}
                              className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400"
                            />
                          </label>
                          <label className="block min-w-0">
                            <span className="text-[11px] text-slate-500">计费币种</span>
                            <select
                              value={activeProvider.priceCurrency ?? '¥'}
                              onChange={(e) => patchProvider(activeProvider.id, (x) => ({ ...x, priceCurrency: e.target.value as '¥' | '$' }))}
                              className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-slate-400"
                            >
                              <option value="¥">人民币 (¥)</option>
                              <option value="$">美元 ($)</option>
                            </select>
                          </label>
                        </div>

                        <div className="space-y-2.5 pt-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[11px] font-medium text-slate-600 min-w-0">
                              可用模型配置（已选 {activeProvider.models.length} 个）
                            </div>
                            <button
                              type="button"
                              onClick={() => void fetchProviderModels(activeProvider)}
                              disabled={activeFetch?.state === 'loading'}
                              className="h-7 px-2.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                            >
                              <RefreshCw size={11} className={`shrink-0 ${activeFetch?.state === 'loading' ? 'animate-spin' : ''}`} />
                              <span>{activeFetch?.state === 'loading' ? '拉取中…' : '拉取模型列表'}</span>
                            </button>
                          </div>
                          {activeFetch?.msg && (
                            <div className={`text-[11px] flex items-center gap-1 ${activeFetch.state === 'error' ? 'text-rose-600' : 'text-emerald-600'}`}>
                              {activeFetch.state === 'error' && <AlertCircle size={11} className="shrink-0" />}
                              <span>{activeFetch.msg}</span>
                            </div>
                          )}

                          <div className="flex items-center gap-2">
                            <SelectMenu
                              className="flex-1 min-w-0"
                              value=""
                              searchable
                              searchPlaceholder="筛选模型..."
                              selectedValues={activeProvider.models}
                              options={(activeProvider.fetchedModels ?? []).map((m) => ({
                                value: m,
                                label: m,
                                hint: activeProvider.models.includes(m) ? '已添加' : undefined,
                              }))}
                              placeholder={
                                (activeProvider.fetchedModels ?? []).length > 0
                                  ? `从拉取的 ${(activeProvider.fetchedModels ?? []).length} 个模型中下拉选择...`
                                  : '请先点击右侧「拉取模型列表」获取可选模型'
                              }
                              emptyText="尚未拉取到模型，请先填写 Key 并点击「拉取模型列表」"
                              onChange={(m) => toggleFetchedModel(activeProvider, m)}
                            />
                            {(activeProvider.fetchedModels ?? []).length > 0 && (
                              <button
                                type="button"
                                onClick={() => addAllFetched(activeProvider)}
                                className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                全部加入
                              </button>
                            )}
                          </div>

                          {activeProvider.models.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {activeProvider.models.map((m) => (
                                <span key={m} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 text-slate-800 text-xs font-mono">
                                  {m}
                                  <button onClick={() => patchProvider(activeProvider.id, (x) => ({ ...x, models: x.models.filter((item) => item !== m) }))} aria-label="移除模型" className="text-slate-400 hover:text-rose-500">
                                    <X size={11} />
                                  </button>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-400">当前尚未选择可用模型；拉取后可在上方下拉框中挑选。</div>
                          )}

                          <div className="flex gap-2 pt-1">
                            <input
                              value={newModelId}
                              onChange={(e) => { setNewModelId(e.target.value); setModelErr('') }}
                              onKeyDown={(e) => e.key === 'Enter' && addModel()}
                              placeholder={`或手动补充模型 ID（如 ${activeProvider.isLocal ? 'qwen2.5-coder:14b' : 'claude-sonnet-4-5'}）`}
                              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400"
                            />
                            <button onClick={addModel} className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap shrink-0">
                              <Plus size={12} /> 手动添加
                            </button>
                          </div>
                          {modelErr && <div className="text-[11px] text-rose-600 flex items-center gap-1"><AlertCircle size={11} /> {modelErr}</div>}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}

            {tab === 'repo' && (
              <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">已连接本地仓库 ({repos.length})</h2>
                    <p className="text-xs text-slate-500 mt-0.5">常驻代理通过文件监听器与 Git Hook 获取本地变更</p>
                  </div>
                  <button onClick={onOpenOnboarding} className="h-8 px-3 rounded-lg bg-[#4268E8] text-white text-xs font-medium flex items-center gap-1 hover:bg-[#3557D0] transition">
                    <FolderPlus size={13} /> 添加仓库
                  </button>
                </div>
                <div className="space-y-2">
                  {repos.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400">
                      尚未连接任何本地项目，点击右上角「添加仓库」选择本地文件夹
                    </div>
                  ) : (
                    repos.map((r) => (
                      <div key={r.id} className="flex items-center justify-between px-3.5 py-2.5 rounded-lg border border-slate-200 bg-slate-50/70 gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-mono font-semibold text-slate-900 truncate">{r.name} · {r.branch}</div>
                          <div className="text-[11px] font-mono text-slate-400 truncate">{r.path}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-emerald-600">{r.status}</span>
                          <button onClick={() => onRemoveRepo(r.id)} aria-label="移除项目" className="text-slate-400 hover:text-rose-500 p-1"><X size={13} /></button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
                <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                  <div>
                    <span className="text-xs font-medium text-slate-700 block mb-1.5">沙箱隔离方式</span>
                    <SelectMenu
                      value={settings.sandboxMode === '本地隔离目录' ? '本地隔离目录' : 'git worktree'}
                      options={[
                        { value: 'git worktree', label: 'git worktree（轻量推荐）' },
                        { value: '本地隔离目录', label: '本地工作区校验' },
                      ]}
                      onChange={(v) => onChange({ sandboxMode: v as WorkbenchSettings['sandboxMode'] })}
                    />
                  </div>
                  <div>
                    <span className="text-xs font-medium text-slate-700 block mb-1.5">外部编辑器跳转 ({formatShortcutLabel('Mod+O')})</span>
                    <SelectMenu
                      value={settings.ide}
                      options={[
                        { value: 'Cursor', label: 'Cursor' },
                        { value: 'VS Code', label: 'VS Code' },
                        { value: 'Zed', label: 'Zed' },
                      ]}
                      onChange={(v) => onChange({ ide: v as WorkbenchSettings['ide'] })}
                    />
                  </div>
                </div>
                <label className="block">
                  <span className="text-xs font-medium text-slate-700">默认验证命令</span>
                  <input value={settings.defaultTestCmd} onChange={(e) => onChange({ defaultTestCmd: e.target.value })} className="mt-1.5 w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400" />
                </label>
              </section>
            )}

            {tab === 'security' && (
              <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">默认授权等级</h2>
                  <p className="text-xs text-slate-500 mt-0.5">控制代理对本地工作区和 Git 分支的写入权限边界</p>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  {([
                    { k: 'L1', name: 'L1 只读建议', desc: '只出 Diff，不自动写文件' },
                    { k: 'L2', name: 'L2 受控写入', desc: '可跑测，写入工作区需确认' },
                    { k: 'L3', name: 'L3 分支自动提交', desc: '单测过即 commit，Push 需确认' },
                  ] as { k: SecurityLevel; name: string; desc: string }[]).map((lv) => (
                    <button key={lv.k} onClick={() => onChange({ securityLevel: lv.k })} className={`p-3 rounded-xl border text-left transition ${settings.securityLevel === lv.k ? 'border-[#4268E8] bg-[#EEF2FF]/60 shadow-sm' : 'border-slate-200 hover:border-slate-300'}`}>
                      <div className="text-xs font-semibold text-slate-900">{lv.name}</div>
                      <div className="text-[11px] text-slate-500 mt-1">{lv.desc}</div>
                    </button>
                  ))}
                </div>
                <div className="pt-2 border-t border-slate-100">
                  <div className="text-xs font-medium text-slate-700 mb-2">受保护路径红线（禁止代理读取或生成补丁）</div>
                  <div className="flex flex-wrap gap-2 mb-2.5">
                    {settings.protectedPaths.map((p) => (
                      <span key={p} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs font-mono">
                        {p}
                        <button onClick={() => onChange({ protectedPaths: settings.protectedPaths.filter((x) => x !== p) })} aria-label="移除"><X size={11} /></button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input value={newPath} onChange={(e) => { setNewPath(e.target.value); setPathErr('') }} onKeyDown={(e) => e.key === 'Enter' && addProtected()} placeholder="添加路径匹配规则，如 src/auth/* 或 config/prod.key" className="flex-1 h-8 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400" />
                    <button onClick={addProtected} className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1"><Plus size={12} /> 添加</button>
                  </div>
                  {pathErr && <div className="mt-1.5 text-[11px] text-rose-600 flex items-center gap-1"><AlertCircle size={11} /> {pathErr}</div>}
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">只验收结果（强制实证验收）</div>
                    <div className="text-[11px] text-slate-500">只要 Agent 修改了源码，汇报前必须运行本地命令或沙箱并附上真实退出码与实证输出</div>
                  </div>
                  <Switch
                    checked={settings.requireEvidence ?? true}
                    onChange={(v) => onChange({ requireEvidence: v })}
                    label="强制实证验收"
                  />
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">发送前自动润色提示词</div>
                    <div className="text-[11px] text-slate-500">发送需求时自动补充工程术语与表达清晰度后再执行（失败时自动回退原文）</div>
                  </div>
                  <Switch
                    checked={settings.autoEnhancePrompt ?? false}
                    onChange={(v) => onChange({ autoEnhancePrompt: v })}
                    label="发送前自动润色提示词"
                  />
                </div>

                {onUpdateSkills && (
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Sparkles size={13} className="text-blue-600" /> 规则大扫除（技能 Prompt 瘦身体检）
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          把能交给静态检查的软约束从 Prompt 中剔除，清理空洞套话与重复规则以节省 Token 并提速
                        </div>
                      </div>
                      {ruleAudit.findings.length > 0 && (
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 whitespace-nowrap shrink-0">
                          可省 {ruleAudit.savableChars} 字符 (~{ruleAudit.savedPct}%)
                        </span>
                      )}
                    </div>

                    {ruleAudit.findings.length === 0 ? (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-3.5 py-2.5 text-xs text-emerald-800 flex items-center justify-between gap-2">
                        <span>当前所有技能约束（共 {ruleAudit.totalChars} 字符）干净精炼，未发现可转自动化或冗余套话。</span>
                        {ruleSweepNote && <span className="font-medium shrink-0">{ruleSweepNote}</span>}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {ruleAudit.findings.map((f) => {
                          const checked = activeFindingIds.includes(f.id)
                          const catLabel = f.category === 'automatable' ? '可转硬检查' : f.category === 'duplicate' ? '跨技能重复' : '空洞套话'
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() =>
                                setSelectedFindingIds(
                                  checked ? activeFindingIds.filter((id) => id !== f.id) : [...activeFindingIds, f.id],
                                )
                              }
                              className="w-full text-left rounded-lg border border-slate-200 bg-[#FBFBFC] hover:bg-slate-50 px-3 py-2 flex items-start gap-2.5"
                            >
                              <span className={`mt-0.5 w-4 h-4 rounded grid place-items-center border shrink-0 ${checked ? 'bg-[#4268E8] border-[#4268E8] text-white' : 'bg-white border-slate-300'}`}>
                                {checked && <Check size={10} strokeWidth={3.5} />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">{catLabel}</span>
                                  <span className="text-[11px] font-semibold text-slate-800">{f.skillName}</span>
                                  <span className="text-[11px] font-mono text-slate-500 truncate">「{f.sentence}」</span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">{f.reason}</div>
                              </div>
                            </button>
                          )
                        })}
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-[11px] text-emerald-700">{ruleSweepNote}</span>
                          <button
                            type="button"
                            disabled={activeFindingIds.length === 0}
                            onClick={() => {
                              const nextSkills = applyRuleCleanup(skills, new Set(activeFindingIds), ruleAudit.findings)
                              onUpdateSkills(nextSkills)
                              setSelectedFindingIds(null)
                              setRuleSweepNote(`✓ 已清理 ${activeFindingIds.length} 条冗余规则`)
                              window.setTimeout(() => setRuleSweepNote(''), 3000)
                            }}
                            className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] disabled:opacity-50 transition"
                          >
                            一键大扫除（清理 {activeFindingIds.length} 条）
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {tab === 'desktop' && (
              <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">跨平台桌面端偏好（Tauri 2）</h2>
                  <p className="text-xs text-slate-500 mt-0.5">适配 Windows / macOS / Linux 原生托盘与系统通知</p>
                </div>
                {[
                  { k: 'autoStart' as const, title: '开机自动启动后台监听', desc: '登录后在后台静默启动常驻编码代理', desktopOnly: true },
                  { k: 'minimizeToTray' as const, title: '关闭主窗口时最小化到系统托盘', desc: '保持工作区监听不中断', desktopOnly: true },
                  { k: 'nativeNotify' as const, title: '文件保存校验未通过时推送系统通知', desc: '开启「保存即检」并授权通知权限后生效', desktopOnly: false },
                ].map((item) => (
                  <div key={item.k} className="flex items-center justify-between py-2 border-b border-slate-100 gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-800 flex items-center gap-2">
                        <span>{item.title}</span>
                        {item.desktopOnly && (
                          <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">仅打包桌面端生效</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">{item.desc}</div>
                    </div>
                    <Switch checked={settings[item.k]} onChange={(v) => onChange({ [item.k]: v })} label={item.title} />
                  </div>
                ))}
                <div className="flex items-center justify-between pt-2 border-b border-slate-100 pb-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">界面外观主题</div>
                    <div className="text-[11px] text-slate-500">支持浅色、深色或自动跟随操作系统外观</div>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 gap-1 shrink-0">
                    {([
                      { v: 'light', l: '浅色' },
                      { v: 'dark', l: '深色' },
                      { v: 'system', l: '跟随系统' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() => onChange({ theme: opt.v })}
                        className={`px-3 h-7 rounded-md text-xs transition ${
                          (settings.theme ?? 'light') === opt.v ? 'bg-white text-slate-900 shadow-sm font-medium' : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        {opt.l}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">Diff 代码预览字号</div>
                    <div className="text-[11px] text-slate-500">调整代码对比区的等宽字体大小</div>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 gap-1 shrink-0">
                    {([
                      { v: '12px', l: '12px (紧凑)' },
                      { v: '13px', l: '13px (标准)' },
                      { v: '14px', l: '14px (舒适)' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.v}
                        onClick={() => onChange({ fontSize: opt.v })}
                        className={`px-3 h-7 rounded-md text-xs font-mono transition ${
                          settings.fontSize === opt.v ? 'bg-white text-slate-900 shadow-sm font-medium' : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        {opt.l}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {tab === 'shortcuts' && (
              <section className="rounded-xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">键盘快捷键配置</h2>
                    <p className="text-[11.5px] text-slate-500 mt-0.5">点击任意快捷键右侧按钮后直接按下新组合键（需包含 Ctrl / ⌘ / Alt），按 Esc 取消录入</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShortcutErr('')
                      setRecordingId(null)
                      onChange({ shortcuts: { ...DEFAULT_SHORTCUTS } })
                    }}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50"
                  >
                    <RotateCcw size={11} /> 恢复默认快捷键
                  </button>
                </div>

                {shortcutErr && (
                  <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">
                    <AlertCircle size={13} className="shrink-0" />
                    <span>{shortcutErr}</span>
                  </div>
                )}

                <div className="rounded-xl border border-slate-200/90 divide-y divide-slate-100">
                  {SHORTCUT_METAS.map((meta) => {
                    const binding = getShortcutBinding(settings.shortcuts, meta.id)
                    const isRecording = recordingId === meta.id
                    const isCustom = binding !== meta.defaultBinding
                    return (
                      <div key={meta.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                        <div>
                          <div className="font-medium text-slate-800">{meta.label}</div>
                          <div className="text-[10.5px] text-slate-400">{meta.group}</div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setShortcutErr('')
                              setRecordingId(isRecording ? null : meta.id)
                            }}
                            onKeyDown={(e) => {
                              if (!isRecording) return
                              e.preventDefault()
                              e.stopPropagation()
                              if (e.key === 'Escape') {
                                setRecordingId(null)
                                return
                              }
                              const nextBinding = recordShortcutFromEvent(e.nativeEvent)
                              if (!nextBinding) {
                                setShortcutErr('快捷键需包含 Ctrl / ⌘ / Alt 等修饰键')
                                return
                              }
                              const conflict = SHORTCUT_METAS.find(
                                (other) => other.id !== meta.id && getShortcutBinding(settings.shortcuts, other.id) === nextBinding,
                              )
                              if (conflict) {
                                setShortcutErr(`组合键 ${formatShortcutLabel(nextBinding)} 与「${conflict.label}」冲突`)
                                return
                              }
                              setShortcutErr('')
                              onChange({
                                shortcuts: {
                                  ...(settings.shortcuts ?? DEFAULT_SHORTCUTS),
                                  [meta.id]: nextBinding,
                                },
                              })
                              setRecordingId(null)
                            }}
                            className={`h-7 min-w-[92px] px-2.5 rounded-lg border font-mono text-[11px] transition ${
                              isRecording
                                ? 'border-blue-500 bg-blue-50 text-blue-700 ring-2 ring-blue-100'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {isRecording ? '请按键…' : formatShortcutLabel(binding)}
                          </button>
                          {isCustom && (
                            <Tooltip content={`恢复默认 (${formatShortcutLabel(meta.defaultBinding)})`}>
                              <button
                                type="button"
                                onClick={() => {
                                  setShortcutErr('')
                                  onChange({
                                    shortcuts: {
                                      ...(settings.shortcuts ?? DEFAULT_SHORTCUTS),
                                      [meta.id]: meta.defaultBinding,
                                    },
                                  })
                                }}
                                aria-label={`恢复 ${meta.label} 默认快捷键`}
                                className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                              >
                                <RotateCcw size={12} />
                              </button>
                            </Tooltip>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
