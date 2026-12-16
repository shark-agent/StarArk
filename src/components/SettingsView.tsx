import { useState } from 'react'
import { getProviderDisplayName, getProviderVendorDisplay, getRepoStatusDisplay, useI18n } from '../i18n'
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
  { id: 'model', labelKey: 'settings.tabModel', icon: Cpu },
  { id: 'repo', labelKey: 'settings.tabRepo', icon: FolderGit2 },
  { id: 'security', labelKey: 'settings.tabSecurity', icon: ShieldAlert },
  { id: 'desktop', labelKey: 'settings.tabDesktop', icon: Laptop },
  { id: 'shortcuts', labelKey: 'settings.tabShortcuts', icon: Keyboard },
] as const

type TabId = (typeof tabs)[number]['id']
type RouteKey = keyof WorkbenchSettings['routes']

// stages and strengths are localized inside SettingsView via useI18n()

type StatusEntry = { state: 'idle' | 'loading' | 'ok' | 'error'; msg?: string }

function validateProviderInput(p: ModelProvider, tr: ReturnType<typeof useI18n>['t']): string | null {
  if (!/^https?:\/\/.+/i.test(p.baseUrl.trim())) return tr('settings.errBaseUrl')
  if (!p.isLocal && !p.apiKey.trim()) return tr('settings.errApiKey')
  return null
}

export default function SettingsView({ settings, skills = [], savedAt, onSaveNow, onResetAll, onChange, onUpdateSkills, repos, onRemoveRepo, onOpenOnboarding, onClose }: Props) {
  const { t: tr } = useI18n()
  const stages: { key: RouteKey; title: string; desc: string }[] = [
    { key: 'fast', title: tr('settings.stageFastTitle'), desc: tr('settings.stageFastDesc') },
    { key: 'coding', title: tr('settings.stageCodingTitle'), desc: tr('settings.stageCodingDesc') },
    { key: 'review', title: tr('settings.stageReviewTitle'), desc: tr('settings.stageReviewDesc') },
  ]
  const strengths: { v: ModelStrength; label: string; tip: string }[] = [
    { v: 'low', label: tr('settings.effLow'), tip: tr('settings.effLowTip') },
    { v: 'medium', label: tr('settings.effMed'), tip: tr('settings.effMedTip') },
    { v: 'high', label: tr('settings.effHigh'), tip: tr('settings.effHighTip') },
    { v: 'max', label: tr('settings.effMax'), tip: tr('settings.effMaxTip') },
  ]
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
    const err = validateProviderInput(p, tr)
    if (err) {
      setPingMap((m) => ({ ...m, [p.id]: { state: 'error', msg: err } }))
      return
    }
    setPingMap((m) => ({ ...m, [p.id]: { state: 'loading', msg: tr('settings.pinging') } }))
    const kind = providerKind(p.id, p.baseUrl, p.kind)
    const res = await fetchProviderModelsRemote(kind, p.baseUrl, p.apiKey)
    if (!res.ok) {
      setPingMap((m) => ({ ...m, [p.id]: { state: 'error', msg: res.message } }))
      return
    }
    setPingMap((m) => ({ ...m, [p.id]: { state: 'ok', msg: tr('settings.pingOk', { ms: res.latencyMs }) } }))
  }

  const fetchProviderModels = async (p: ModelProvider) => {
    const err = validateProviderInput(p, tr)
    if (err) {
      setFetchMap((m) => ({ ...m, [p.id]: { state: 'error', msg: err } }))
      return
    }
    setFetchMap((m) => ({ ...m, [p.id]: { state: 'loading', msg: tr('settings.fetching') } }))
    const kind = providerKind(p.id, p.baseUrl, p.kind)
    const res = await fetchProviderModelsRemote(kind, p.baseUrl, p.apiKey)
    if (!res.ok) {
      setFetchMap((m) => ({ ...m, [p.id]: { state: 'error', msg: res.message } }))
      return
    }
    if (res.models.length === 0) {
      setFetchMap((m) => ({ ...m, [p.id]: { state: 'error', msg: tr('settings.fetchZero', { status: res.status }) } }))
      return
    }
    const added = res.models.filter((m) => !(p.fetchedModels ?? []).includes(m))
    patchProvider(p.id, (x) => ({
      ...x,
      fetchedModels: res.models,
    }))
    setFetchMap((m) => ({
      ...m,
      [p.id]: { state: 'ok', msg: `${res.message}${added.length > 0 ? tr('settings.fetchFoundSuffix', { count: added.length }) : tr('settings.fetchSelectSuffix')}` },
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
      setModelErr(tr('settings.errModelId'))
      return
    }
    if (activeProvider.models.includes(m)) {
      setModelErr(tr('settings.errModelDup', { model: m }))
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
      setProviderErr(tr('settings.errProvName'))
      return
    }
    if (!/^https?:\/\/.+/i.test(url)) {
      setProviderErr(tr('settings.errProvUrl'))
      return
    }
    setProviderErr('')
    const id = `p-${Date.now()}`
    const vendorMap: Record<ProviderKind, string> = {
      openai: tr('settings.kindOpenai'),
      anthropic: tr('settings.kindAnthropic'),
      gemini: tr('settings.kindGemini'),
      ollama: tr('settings.kindOllama'),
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
      setPathErr(tr('settings.errPathEmpty'))
      return
    }
    if (settings.protectedPaths.includes(p)) {
      setPathErr(tr('settings.errPathDup', { path: p }))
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
              <Tooltip content={tr('settings.backToChat')} shortcut="Esc">
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
                >
                  <ArrowLeft size={13} /> {tr('settings.backToChat')}
                </button>
              </Tooltip>
              <h1 className="text-[20px] font-bold text-slate-900">{tr('settings.title')}</h1>
            </div>
            <p className="mt-1 text-xs text-slate-500">{tr('settings.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {savedAt && <span className="text-[11px] text-emerald-600 font-mono">{justSaved ? tr('settings.savedDisk') : tr('settings.savedLocalAt', { time: savedAt })}</span>}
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
              {tr('settings.resetDefaults')}
            </button>
            <button
              onClick={() => {
                onSaveNow()
                setJustSaved(true)
                window.setTimeout(() => setJustSaved(false), 1800)
              }}
              className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] flex items-center gap-1 shadow-xs transition"
            >
              <Check size={13} /> {tr('settings.saveNow')}
            </button>
          </div>
        </div>

        <div className="mt-6 flex flex-col md:flex-row gap-5 md:gap-6 items-start">
          <nav className="w-full md:w-48 shrink-0 flex md:flex-col gap-1 overflow-x-auto md:overflow-visible pb-1 md:pb-0">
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
                  <Ic size={15} className="shrink-0" /> <span className="truncate">{tr(t.labelKey)}</span>
                </button>
              )
            })}
          </nav>

          <div className="flex-1 min-w-0 space-y-5">
            {tab === 'model' && (
              <>
                <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3.5">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">{tr('settings.routingTitle')}</h2>
                    <div className="my-3 rounded-lg border border-slate-200 p-3 space-y-3 text-xs">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={settings.collaboration?.enabled ?? false} onChange={(e) => onChange({ collaboration: { concurrency: 3, shardSize: 8, timeoutMs: 45000, maxRetries: 1, ...settings.collaboration, enabled: e.target.checked } })} />
                        {tr('settings.multiAgentLabel')}
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        {([
                          ['concurrency', tr('settings.maConcurrency'), 1, 8, 3],
                          ['shardSize', tr('settings.maShardSize'), 1, 20, 8],
                          ['timeoutMs', tr('settings.maTimeoutMs'), 1000, 300000, 45000],
                          ['maxRetries', tr('settings.maMaxRetries'), 0, 3, 1],
                        ] as const).map(([key, label, min, max, fallback]) => (
                          <label key={key} className="space-y-1">
                            <span>{label}</span>
                            <input type="number" min={min} max={max} value={settings.collaboration?.[key] ?? fallback} className="block w-full rounded border border-slate-200 px-2 py-1" onChange={(e) => onChange({ collaboration: { enabled: false, concurrency: 3, shardSize: 8, timeoutMs: 45000, maxRetries: 1, ...settings.collaboration, [key]: Math.max(min, Math.min(max, Number(e.target.value) || min)) } })} />
                          </label>
                        ))}
                      </div>
                      <p className="text-slate-500">{tr('settings.maNote')}</p>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">{tr('settings.routingDesc')}</p>
                  </div>

                  {enabledProviders.length === 0 ? (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex items-center gap-2">
                      <AlertCircle size={14} /> {tr('settings.noProviderWarn')}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {stages.map((st) => {
                        const route = settings.routes[st.key]
                        const prov = enabledProviders.find((p) => p.id === route.providerId) ?? enabledProviders[0]
                        const provModels = prov?.models ?? []
                        const curStrengthTip = strengths.find((s) => s.v === route.strength)?.tip ?? ''
                        return (
                          <div key={st.key} className="rounded-xl border border-slate-200 bg-[#FBFBFC] p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-semibold text-slate-900">{st.title}</div>
                                <div className="text-[11px] text-slate-500">{st.desc}</div>
                              </div>
                              <span className="text-[11px] text-slate-500 font-mono">{tr('settings.strengthPrefix', { tip: curStrengthTip })}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <SelectMenu
                                className="w-full sm:w-[136px] shrink-0"
                                value={prov.id}
                                options={enabledProviders.map((p) => ({ value: p.id, label: getProviderDisplayName(p, tr) }))}
                                onChange={(pid) => switchRouteProvider(st.key, pid)}
                              />
                              <SelectMenu
                                className="flex-1 min-w-[160px]"
                                value={provModels.includes(route.model) ? route.model : ''}
                                options={provModels.map((m) => ({ value: m, label: m }))}
                                placeholder={provModels.length === 0 ? tr('settings.selectModelEmpty') : tr('settings.selectModelPlaceholder')}
                                emptyText={tr('settings.providerNoModels')}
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
                        <div className="text-xs font-semibold text-slate-900">{tr('settings.fallbackTitle')}</div>
                        <div className="text-[11px] text-slate-500">{tr('settings.fallbackDesc')}</div>
                      </div>
                      {settings.fallbackRoute?.providerId && (
                        <button
                          type="button"
                          onClick={() => onChange({ fallbackRoute: undefined })}
                          className="text-[11px] text-slate-400 hover:text-rose-600"
                        >
                          {tr('settings.clear')}
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <SelectMenu
                        value={settings.fallbackRoute?.providerId ?? ''}
                        options={[
                          { value: '', label: tr('settings.fallbackNone') },
                          ...enabledProviders.map((p) => ({ value: p.id, label: getProviderDisplayName(p, tr) })),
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
                        placeholder={tr('settings.fallbackPlaceholder')}
                        emptyText={tr('settings.needEnabledProv')}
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
                        <div className="text-xs font-semibold text-slate-900">{tr('settings.mergeTitle')}</div>
                        <div className="text-[11px] text-slate-500">{tr('settings.mergeDesc')}</div>
                      </div>
                      {settings.mergeRoute?.providerId && (
                        <button
                          type="button"
                          onClick={() => onChange({ mergeRoute: undefined })}
                          className="text-[11px] text-slate-400 hover:text-rose-600 whitespace-nowrap shrink-0"
                        >
                          {tr('settings.clear')}
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <SelectMenu
                        value={settings.mergeRoute?.providerId ?? ''}
                        options={[
                          { value: '', label: tr('settings.mergeFollowCoding') },
                          ...enabledProviders.map((p) => ({ value: p.id, label: getProviderDisplayName(p, tr) })),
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
                        placeholder={settings.mergeRoute?.providerId ? tr('settings.mergePlaceholder') : tr('settings.mergePlaceholderCoding')}
                        emptyText={tr('settings.needEnabledProv')}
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
                      <div className="text-xs font-semibold text-slate-800">{tr('settings.localFallbackTitle')}</div>
                      <div className="text-[11px] text-slate-500">{tr('settings.localFallbackDesc')}</div>
                    </div>
                    <Switch checked={settings.localFallback} onChange={(v) => onChange({ localFallback: v })} label={tr('settings.localFallbackAria')} />
                  </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white">
                  <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 rounded-t-xl">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-slate-900">{tr('settings.providersTitle')}</h2>
                      <p className="text-xs text-slate-500 mt-0.5">{tr('settings.providersDesc')}</p>
                    </div>
                    <button onClick={() => { setAddingProvider((v) => !v); setProviderErr('') }} className="h-8 px-3 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition">
                      <Plus size={13} className="shrink-0" /> {tr('settings.addProviderBtn')}
                    </button>
                  </div>

                  {addingProvider && (
                    <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-3 fade-up">
                      <div className="text-xs font-semibold text-slate-900">{tr('settings.addCustomTitle')}</div>
                      <div className="grid grid-cols-2 gap-3">
                        <input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder={tr('settings.customNamePlaceholder')} className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-slate-400" />
                        <SelectMenu
                          value={customKind}
                          options={[
                            { value: 'openai', label: 'OpenAI (/models or /v1/models)' },
                            { value: 'anthropic', label: 'Anthropic (/v1/models)' },
                            { value: 'gemini', label: 'Google Gemini (/v1beta/models)' },
                            { value: 'ollama', label: 'Ollama (/api/tags)' },
                          ]}
                          onChange={(v) => setCustomKind(v as ProviderKind)}
                        />
                        <input value={customUrl} onChange={(e) => setCustomUrl(e.target.value)} placeholder={tr('settings.customUrlPlaceholder')} className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-slate-400" />
                        <input value={customKey} onChange={(e) => setCustomKey(e.target.value)} placeholder={tr('settings.customKeyPlaceholder')} className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-mono outline-none focus:border-slate-400" />
                      </div>
                      {providerErr && <div className="text-xs text-rose-600 flex items-center gap-1.5"><AlertCircle size={13} /> {providerErr}</div>}
                      <div className="flex justify-end gap-2">
                        <button onClick={() => setAddingProvider(false)} className="h-8 px-3 rounded-md border border-slate-200 bg-white text-xs text-slate-600">{tr('settings.cancel')}</button>
                        <button onClick={() => createCustomProvider(false)} className="h-8 px-3 rounded-md border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-100">{tr('settings.saveOnly')}</button>
                        <button onClick={() => createCustomProvider(true)} className="h-8 px-3.5 rounded-md bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] transition">{tr('settings.saveAndFetch')}</button>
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
                                <span className={`text-xs truncate ${sel ? 'font-semibold text-slate-900' : 'font-medium text-slate-700'}`}>
                                  {getProviderDisplayName(p, tr)}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-400 pl-3 whitespace-nowrap">{tr('settings.modelCount', { count: p.models.length })}</div>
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
                              <h3 className="text-sm font-semibold text-slate-900">
                                {getProviderDisplayName(activeProvider, tr)}
                              </h3>
                              <span className="text-[11px] text-slate-400">{getProviderVendorDisplay(activeProvider.vendor, tr)}</span>
                            </div>
                            {activePing?.state === 'error' && (
                              <div className="text-[11px] text-rose-600 mt-1 flex items-center gap-1"><AlertCircle size={11} className="shrink-0" /> {activePing.msg}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <button onClick={() => void testProvider(activeProvider)} className="h-7 px-2.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap shrink-0">
                              {activePing?.state === 'ok' && <Check size={11} className="text-emerald-600" />}
                              {activePing?.state === 'error' && <AlertCircle size={11} className="text-rose-500" />}
                              {activePing?.state === 'loading' ? tr('settings.testing') : activePing?.state === 'ok' ? activePing.msg : activePing?.state === 'error' ? tr('settings.testFail') : tr('settings.testConn')}
                            </button>
                            <Switch checked={activeProvider.enabled} onChange={(v) => patchProvider(activeProvider.id, (x) => ({ ...x, enabled: v }))} label={tr('settings.enableProviderAria', { name: activeProvider.name })} />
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
                            <span className="text-[11px] text-slate-500">{activeProvider.isLocal ? tr('settings.localConnMode') : tr('settings.apiKeyLabel')}</span>
                            <div className="mt-1 flex items-center h-8 px-2.5 rounded-lg border border-slate-200 focus-within:border-slate-400">
                              <input
                                type={showKey[activeProvider.id] || activeProvider.isLocal ? 'text' : 'password'}
                                disabled={activeProvider.isLocal}
                                value={activeProvider.isLocal && activeProvider.apiKey === '无需密钥 · 本地直连' ? tr('settings.ollamaNoKey') : activeProvider.apiKey}
                                placeholder={tr('settings.apiKeyPlaceholder')}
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
                            <span className="text-[11px] text-slate-500">{tr('settings.priceInLabel')}</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder={tr('settings.priceAutoPlaceholder')}
                              value={activeProvider.priceInPerM ?? ''}
                              onChange={(e) => {
                                const val = e.target.value === '' ? undefined : Number(e.target.value)
                                patchProvider(activeProvider.id, (x) => ({ ...x, priceInPerM: Number.isFinite(val) ? val : undefined }))
                              }}
                              className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400"
                            />
                          </label>
                          <label className="block min-w-0">
                            <span className="text-[11px] text-slate-500">{tr('settings.priceOutLabel')}</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder={tr('settings.priceAutoPlaceholder')}
                              value={activeProvider.priceOutPerM ?? ''}
                              onChange={(e) => {
                                const val = e.target.value === '' ? undefined : Number(e.target.value)
                                patchProvider(activeProvider.id, (x) => ({ ...x, priceOutPerM: Number.isFinite(val) ? val : undefined }))
                              }}
                              className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400"
                            />
                          </label>
                          <label className="block min-w-0">
                            <span className="text-[11px] text-slate-500">{tr('settings.currencyLabel')}</span>
                            <select
                              value={activeProvider.priceCurrency ?? '¥'}
                              onChange={(e) => patchProvider(activeProvider.id, (x) => ({ ...x, priceCurrency: e.target.value as '¥' | '$' }))}
                              className="mt-1 w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:border-slate-400"
                            >
                              <option value="¥">{tr('settings.currencyCny')}</option>
                              <option value="$">{tr('settings.currencyUsd')}</option>
                            </select>
                          </label>
                        </div>

                        <div className="space-y-2.5 pt-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[11px] font-medium text-slate-600 min-w-0">
                              {tr('settings.availModelsCount', { count: activeProvider.models.length })}
                            </div>
                            <button
                              type="button"
                              onClick={() => void fetchProviderModels(activeProvider)}
                              disabled={activeFetch?.state === 'loading'}
                              className="h-7 px-2.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                            >
                              <RefreshCw size={11} className={`shrink-0 ${activeFetch?.state === 'loading' ? 'animate-spin' : ''}`} />
                              <span>{activeFetch?.state === 'loading' ? tr('settings.fetching') : tr('settings.fetchModelsBtn')}</span>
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
                              searchPlaceholder={tr('settings.filterModels')}
                              selectedValues={activeProvider.models}
                              options={(activeProvider.fetchedModels ?? []).map((m) => ({
                                value: m,
                                label: m,
                                hint: activeProvider.models.includes(m) ? tr('settings.addedHint') : undefined,
                              }))}
                              placeholder={
                                (activeProvider.fetchedModels ?? []).length > 0
                                  ? tr('settings.pickFetchedPlaceholder', { count: (activeProvider.fetchedModels ?? []).length })
                                  : tr('settings.clickFetchPlaceholder')
                              }
                              emptyText={tr('settings.noFetchedEmpty')}
                              onChange={(m) => toggleFetchedModel(activeProvider, m)}
                            />
                            {(activeProvider.fetchedModels ?? []).length > 0 && (
                              <button
                                type="button"
                                onClick={() => addAllFetched(activeProvider)}
                                className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                {tr('settings.addAllFetched')}
                              </button>
                            )}
                          </div>

                          {activeProvider.models.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {activeProvider.models.map((m) => (
                                <span key={m} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 text-slate-800 text-xs font-mono">
                                  {m}
                                  <button onClick={() => patchProvider(activeProvider.id, (x) => ({ ...x, models: x.models.filter((item) => item !== m) }))} aria-label={tr('settings.removeModelAria')} className="text-slate-400 hover:text-rose-500">
                                    <X size={11} />
                                  </button>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-400">{tr('settings.noModelsSelected')}</div>
                          )}

                          <div className="flex gap-2 pt-1">
                            <input
                              value={newModelId}
                              onChange={(e) => { setNewModelId(e.target.value); setModelErr('') }}
                              onKeyDown={(e) => e.key === 'Enter' && addModel()}
                              placeholder={tr('settings.manualModelPlaceholder', { ex: activeProvider.isLocal ? 'qwen2.5-coder:14b' : 'claude-sonnet-4-5' })}
                              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400"
                            />
                            <button onClick={addModel} className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap shrink-0">
                              <Plus size={12} /> {tr('settings.addManualBtn')}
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
                    <h2 className="text-sm font-semibold text-slate-900">{tr('settings.reposTitle', { count: repos.length })}</h2>
                    <p className="text-xs text-slate-500 mt-0.5">{tr('settings.reposDesc')}</p>
                  </div>
                  <button onClick={onOpenOnboarding} className="h-8 px-3 rounded-lg bg-[#4268E8] text-white text-xs font-medium flex items-center gap-1 hover:bg-[#3557D0] transition">
                    <FolderPlus size={13} /> {tr('settings.addRepoBtn')}
                  </button>
                </div>
                <div className="space-y-2">
                  {repos.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400">
                      {tr('settings.noReposEmpty')}
                    </div>
                  ) : (
                    repos.map((r) => (
                      <div key={r.id} className="flex items-center justify-between px-3.5 py-2.5 rounded-lg border border-slate-200 bg-slate-50/70 gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-mono font-semibold text-slate-900 truncate">{r.name} · {r.branch}</div>
                          <div className="text-[11px] font-mono text-slate-400 truncate">{r.path}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-emerald-600">{getRepoStatusDisplay(r.status, tr)}</span>
                          <button onClick={() => onRemoveRepo(r.id)} aria-label={tr('settings.removeRepoAria')} className="text-slate-400 hover:text-rose-500 p-1"><X size={13} /></button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
                <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                  <div>
                    <span className="text-xs font-medium text-slate-700 block mb-1.5">{tr('settings.sandboxModeLabel')}</span>
                    <SelectMenu
                      value={settings.sandboxMode === '本地隔离目录' ? '本地隔离目录' : 'git worktree'}
                      options={[
                        { value: 'git worktree', label: tr('settings.sandboxWorktree') },
                        { value: '本地隔离目录', label: tr('settings.sandboxLocal') },
                      ]}
                      onChange={(v) => onChange({ sandboxMode: v as WorkbenchSettings['sandboxMode'] })}
                    />
                  </div>
                  <div>
                    <span className="text-xs font-medium text-slate-700 block mb-1.5">{tr('settings.ideLabel', { shortcut: formatShortcutLabel('Mod+O') })}</span>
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
                  <span className="text-xs font-medium text-slate-700">{tr('settings.verifyCmdLabel')}</span>
                  <input value={settings.defaultTestCmd} onChange={(e) => onChange({ defaultTestCmd: e.target.value })} className="mt-1.5 w-full h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400" />
                </label>
              </section>
            )}

            {tab === 'security' && (
              <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">{tr('settings.secLevelTitle')}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">{tr('settings.secLevelDesc')}</p>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  {([
                    { k: 'L1', name: tr('settings.l1Name'), desc: tr('settings.l1Desc') },
                    { k: 'L2', name: tr('settings.l2Name'), desc: tr('settings.l2Desc') },
                    { k: 'L3', name: tr('settings.l3Name'), desc: tr('settings.l3Desc') },
                  ] as { k: SecurityLevel; name: string; desc: string }[]).map((lv) => (
                    <button key={lv.k} onClick={() => onChange({ securityLevel: lv.k })} className={`p-3 rounded-xl border text-left transition ${settings.securityLevel === lv.k ? 'border-[#4268E8] bg-[#EEF2FF]/60 shadow-sm' : 'border-slate-200 hover:border-slate-300'}`}>
                      <div className="text-xs font-semibold text-slate-900">{lv.name}</div>
                      <div className="text-[11px] text-slate-500 mt-1">{lv.desc}</div>
                    </button>
                  ))}
                </div>
                <div className="pt-2 border-t border-slate-100">
                  <div className="text-xs font-medium text-slate-700 mb-2">{tr('settings.protectedPathsLabel')}</div>
                  <div className="flex flex-wrap gap-2 mb-2.5">
                    {settings.protectedPaths.map((p) => (
                      <span key={p} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs font-mono">
                        {p}
                        <button onClick={() => onChange({ protectedPaths: settings.protectedPaths.filter((x) => x !== p) })} aria-label={tr('settings.removeAria')}><X size={11} /></button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input value={newPath} onChange={(e) => { setNewPath(e.target.value); setPathErr('') }} onKeyDown={(e) => e.key === 'Enter' && addProtected()} placeholder={tr('settings.protectedPlaceholder')} className="flex-1 h-8 px-3 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-slate-400" />
                    <button onClick={addProtected} className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-1"><Plus size={12} /> {tr('settings.addBtn')}</button>
                  </div>
                  {pathErr && <div className="mt-1.5 text-[11px] text-rose-600 flex items-center gap-1"><AlertCircle size={11} /> {pathErr}</div>}
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">{tr('settings.requireEvidenceTitle')}</div>
                    <div className="text-[11px] text-slate-500">{tr('settings.requireEvidenceDesc')}</div>
                  </div>
                  <Switch
                    checked={settings.requireEvidence ?? true}
                    onChange={(v) => onChange({ requireEvidence: v })}
                    label={tr('settings.requireEvidenceTitle')}
                  />
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">{tr('settings.autoEnhanceTitle')}</div>
                    <div className="text-[11px] text-slate-500">{tr('settings.autoEnhanceDesc')}</div>
                  </div>
                  <Switch
                    checked={settings.autoEnhancePrompt ?? false}
                    onChange={(v) => onChange({ autoEnhancePrompt: v })}
                    label={tr('settings.autoEnhanceTitle')}
                  />
                </div>

                {onUpdateSkills && (
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Sparkles size={13} className="text-blue-600" /> {tr('settings.sweepTitle')}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {tr('settings.sweepDesc')}
                        </div>
                      </div>
                      {ruleAudit.findings.length > 0 && (
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 whitespace-nowrap shrink-0">
                          {tr('settings.sweepSavable', { chars: ruleAudit.savableChars, pct: ruleAudit.savedPct })}
                        </span>
                      )}
                    </div>

                    {ruleAudit.findings.length === 0 ? (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-3.5 py-2.5 text-xs text-emerald-800 flex items-center justify-between gap-2">
                        <span>{tr('settings.sweepClean', { chars: ruleAudit.totalChars })}</span>
                        {ruleSweepNote && <span className="font-medium shrink-0">{ruleSweepNote}</span>}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {ruleAudit.findings.map((f) => {
                          const checked = activeFindingIds.includes(f.id)
                          const catLabel = f.category === 'automatable' ? tr('settings.catAuto') : f.category === 'duplicate' ? tr('settings.catDup') : tr('settings.catFluff')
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
                              setRuleSweepNote(tr('settings.sweepDoneNote', { count: activeFindingIds.length }))
                              window.setTimeout(() => setRuleSweepNote(''), 3000)
                            }}
                            className="h-8 px-3.5 rounded-lg bg-[#4268E8] text-white text-xs font-medium hover:bg-[#3557D0] disabled:opacity-50 transition"
                          >
                            {tr('settings.sweepBtn', { count: activeFindingIds.length })}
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
                  <h2 className="text-sm font-semibold text-slate-900">{tr('settings.desktopTitle')}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">{tr('settings.desktopDesc')}</p>
                </div>
                {[
                  { k: 'autoStart' as const, title: tr('settings.autoStartTitle'), desc: tr('settings.autoStartDesc'), desktopOnly: true },
                  { k: 'minimizeToTray' as const, title: tr('settings.trayTitle'), desc: tr('settings.trayDesc'), desktopOnly: true },
                  { k: 'nativeNotify' as const, title: tr('settings.notifyTitle'), desc: tr('settings.notifyDesc'), desktopOnly: false },
                ].map((item) => (
                  <div key={item.k} className="flex items-center justify-between py-2 border-b border-slate-100 gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-800 flex items-center gap-2">
                        <span>{item.title}</span>
                        {item.desktopOnly && (
                          <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">{tr('settings.desktopOnlyBadge')}</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">{item.desc}</div>
                    </div>
                    <Switch checked={settings[item.k]} onChange={(v) => onChange({ [item.k]: v })} label={item.title} />
                  </div>
                ))}
                <div className="flex items-center justify-between pt-2 border-b border-slate-100 pb-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">{tr('settings.languageTitle')}</div>
                    <div className="text-[11px] text-slate-500">{tr('settings.languageDesc')}</div>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 gap-1 shrink-0">
                    {([
                      { v: 'system', l: tr('settings.languageSystem') },
                      { v: 'zh-CN', l: tr('settings.languageZh') },
                      { v: 'en-US', l: tr('settings.languageEn') },
                    ] as const).map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() => onChange({ locale: opt.v })}
                        className={`px-3 h-7 rounded-md text-xs transition ${
                          (settings.locale ?? 'zh-CN') === opt.v ? 'bg-white text-slate-900 shadow-sm font-medium' : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        {opt.l}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-b border-slate-100 pb-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">{tr('settings.themeTitle')}</div>
                    <div className="text-[11px] text-slate-500">{tr('settings.themeDesc')}</div>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 gap-1 shrink-0">
                    {([
                      { v: 'light', l: tr('settings.themeLight') },
                      { v: 'dark', l: tr('settings.themeDark') },
                      { v: 'system', l: tr('settings.themeSystem') },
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
                    <div className="text-xs font-semibold text-slate-800">{tr('settings.fontSizeTitle')}</div>
                    <div className="text-[11px] text-slate-500">{tr('settings.fontSizeDesc')}</div>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 gap-1 shrink-0">
                    {([
                      { v: '12px', l: tr('settings.fontCompact') },
                      { v: '13px', l: tr('settings.fontStandard') },
                      { v: '14px', l: tr('settings.fontComfort') },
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
                    <h2 className="text-sm font-semibold text-slate-900">{tr('settings.shortcutsTitle')}</h2>
                    <p className="text-[11.5px] text-slate-500 mt-0.5">{tr('settings.shortcutsDesc')}</p>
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
                    <RotateCcw size={11} /> {tr('settings.resetShortcuts')}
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
                    const metaLabel = tr(`shortcut.${meta.id}`)
                    const metaGroup = meta.group === '全局导航' ? tr('shortcut.groupNav') : tr('shortcut.groupWorkspace')
                    return (
                      <div key={meta.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                        <div>
                          <div className="font-medium text-slate-800">{metaLabel}</div>
                          <div className="text-[10.5px] text-slate-400">{metaGroup}</div>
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
                                setShortcutErr(tr('settings.errShortcutMod'))
                                return
                              }
                              const conflict = SHORTCUT_METAS.find(
                                (other) => other.id !== meta.id && getShortcutBinding(settings.shortcuts, other.id) === nextBinding,
                              )
                              if (conflict) {
                                setShortcutErr(tr('settings.errShortcutConflict', { binding: formatShortcutLabel(nextBinding), label: tr(`shortcut.${conflict.id}`) }))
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
                            {isRecording ? tr('settings.pressKey') : formatShortcutLabel(binding)}
                          </button>
                          {isCustom && (
                            <Tooltip content={tr('settings.restoreDefaultTip', { binding: formatShortcutLabel(meta.defaultBinding) })}>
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
                                aria-label={tr('settings.restoreDefaultAria', { label: metaLabel })}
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
