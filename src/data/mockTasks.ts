import type {
  Agent,
  NotificationItem,
  RepoItem,
  Skill,
  Task,
  WorkbenchSettings,
} from '../types/agent'

export const repos: RepoItem[] = []

export const agents: Agent[] = [
  { id: 'feature', name: '新需求开发', desc: '待命 · 支持新增文件与功能开发', status: 'idle', lastActive: '待命', taskId: 'feature', repo: '' },
  { id: 'ci', name: 'Bug 修复与 CI', desc: '待命 · 报错诊断与自动修复', status: 'idle', lastActive: '待命', taskId: 'ci', repo: '' },
  { id: 'pr', name: '代码审查', desc: '待命 · PR Diff 与全库巡检', status: 'idle', lastActive: '待命', taskId: 'pr', repo: '' },
  { id: 'deps', name: '重构与依赖', desc: '待命 · 技术债清理与安全升级', status: 'idle', lastActive: '待命', taskId: 'deps', repo: '' },
]

export const baseSkills: Skill[] = [
  {
    id: 'sk-ci-fix',
    name: 'TypeScript / 单测报错自动修复',
    desc: '模板 · 捕获编译/测试报错并最小修复',
    icon: 'ci',
    builtin: true,
    enabled: true,
    agentId: 'ci',
    promptTemplate: '运行校验命令捕获真实报错日志，定位根本原因并生成最小化类型或逻辑修复补丁。',
    constraints: '优先修复根因，禁止使用 any、@ts-ignore 或删除现有逻辑来掩盖报错。',
    sandboxCmd: 'npx tsc --noEmit',
    maxFiles: 4,
    keepAssertions: true,
    debate: false,
    runCount: 0,
    lastRun: '尚未复用',
    runs: [],
  },
  {
    id: 'sk-pr-review',
    name: 'PR 边界空值与并发隐患审查',
    desc: '模板 · 空值防御、竞态与资源清理检查',
    icon: 'shield',
    builtin: true,
    enabled: true,
    agentId: 'pr',
    promptTemplate: '重点审查所选源码与当前 git diff 中的空值边界、异步竞态、未清理定时器/订阅以及异常路径，给出最小安全修复补丁。',
    constraints: '只修复真实可复现的隐患，不做无关格式调整；保持对外接口行为不变。',
    sandboxCmd: 'npx tsc --noEmit',
    maxFiles: 5,
    keepAssertions: true,
    debate: true,
    runCount: 0,
    lastRun: '尚未复用',
    runs: [],
  },
  {
    id: 'sk-stretch-lean',
    name: '极限瘦身重构',
    desc: '高目标 · 功能等价下消除重复并压缩代码量',
    icon: 'zap',
    builtin: true,
    enabled: true,
    agentId: 'deps',
    promptTemplate: '请在不破坏任何既有外部行为与类型约束的前提下，以“将目标模块冗余代码量减半”为极限目标进行审计与重构：抽离重复逻辑、消除冗余状态与死代码，并用校验命令实证功能无回归。',
    constraints: '重构前后对外接口与边界行为必须完全等价；严禁删减真实业务分支。',
    sandboxCmd: 'npx tsc --noEmit',
    maxFiles: 6,
    keepAssertions: true,
    debate: false,
    runCount: 0,
    lastRun: '尚未复用',
    runs: [],
  },
  {
    id: 'sk-stretch-perf',
    name: '极限性能优化',
    desc: '高目标 · 追求数量级提速（算法/缓存/渲染/并发）',
    icon: 'pkg',
    builtin: true,
    enabled: true,
    agentId: 'deps',
    promptTemplate: '请以“让核心链路提速 10x~100x”为极限目标分析当前性能瓶颈（如嵌套遍历、重复渲染、串行 I/O 或无缓存计算），给出高收益优化补丁并用实际命令/基准对比实证前后差异。',
    constraints: '不得为追求速度牺牲数据正确性与错误边界处理。',
    sandboxCmd: 'npx tsc --noEmit',
    maxFiles: 5,
    keepAssertions: true,
    debate: false,
    runCount: 0,
    lastRun: '尚未复用',
    runs: [],
  },
]

export function mergeWithBaseSkills(list: Skill[]): Skill[] {
  const existingIds = new Set(list.map((s) => s.id))
  const missingBuiltins = baseSkills.filter((b) => !existingIds.has(b.id))
  return [...list, ...missingBuiltins]
}

export function normalizeSkill(raw: Partial<Skill> & { id: string; name: string }): Skill {
  const builtinMatch = baseSkills.find((b) => b.id === raw.id)
  const isLegacyCi = raw.id === 'sk-ci-fix' && (raw.desc?.startsWith('事件触发') || raw.sandboxCmd === 'npm test && npx tsc --noEmit')
  const isLegacyPr = raw.id === 'sk-pr-review' && (raw.desc?.startsWith('PR 提交') || raw.sandboxCmd === 'npm run lint && npm test -- --run')
  const migratedBuiltin = isLegacyCi || isLegacyPr

  return {
    id: raw.id,
    name: raw.name,
    desc: (migratedBuiltin ? builtinMatch?.desc : raw.desc) ?? builtinMatch?.desc ?? '已沉淀的复用编码技能模板',
    icon: raw.icon ?? builtinMatch?.icon ?? 'zap',
    builtin: raw.builtin ?? builtinMatch?.builtin,
    enabled: raw.enabled ?? true,
    agentId: (migratedBuiltin ? builtinMatch?.agentId : raw.agentId) ?? builtinMatch?.agentId ?? 'feature',
    promptTemplate: raw.promptTemplate ?? builtinMatch?.promptTemplate ?? raw.desc ?? '',
    constraints: raw.constraints ?? builtinMatch?.constraints ?? '修改保持最小且精确，不引入额外回归风险。',
    sandboxCmd: (migratedBuiltin ? builtinMatch?.sandboxCmd : raw.sandboxCmd) ?? builtinMatch?.sandboxCmd ?? 'npx tsc --noEmit',
    maxFiles: raw.maxFiles ?? builtinMatch?.maxFiles ?? 5,
    keepAssertions: raw.keepAssertions ?? true,
    debate: raw.debate ?? builtinMatch?.debate ?? false,
    runCount: raw.runCount ?? 0,
    lastRun: raw.lastRun ?? '尚未复用',
    runs: Array.isArray(raw.runs) ? raw.runs : [],
  }
}

export const tasks: Task[] = []

export const initialNotifications: NotificationItem[] = []

export const defaultSettings: WorkbenchSettings = {
  providers: [
    {
      id: 'p-anthropic',
      name: 'Anthropic',
      vendor: 'Claude 系列',
      enabled: true,
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: '',
      models: [],
      fetchedModels: [],
    },
    {
      id: 'p-google',
      name: 'Google Gemini',
      vendor: 'Gemini 系列',
      enabled: true,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: '',
      models: [],
      fetchedModels: [],
    },
    {
      id: 'p-openai',
      name: 'OpenAI',
      vendor: 'GPT / Codex',
      enabled: false,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      models: [],
      fetchedModels: [],
    },
    {
      id: 'p-deepseek',
      name: 'DeepSeek',
      vendor: 'DeepSeek API',
      enabled: true,
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      models: [],
      fetchedModels: [],
    },
    {
      id: 'p-ollama',
      name: 'Ollama (本地离线)',
      vendor: 'Local Runtime',
      enabled: true,
      baseUrl: 'http://127.0.0.1:11434',
      apiKey: '无需密钥 · 本地直连',
      models: [],
      fetchedModels: [],
      isLocal: true,
    },
  ],
  routes: {
    fast: { providerId: 'p-google', model: '', strength: 'low' },
    coding: { providerId: 'p-anthropic', model: '', strength: 'high' },
    review: { providerId: 'p-deepseek', model: '', strength: 'medium' },
  },
  localFallback: true,
  ide: 'Cursor',
  sandboxMode: 'git worktree',
  defaultTestCmd: 'npx tsc --noEmit',
  requireEvidence: true,
  securityLevel: 'L2',
  protectedPaths: ['.env*', 'secrets/**', 'deploy/prod/*'],
  autoStart: true,
  minimizeToTray: true,
  nativeNotify: true,
  fontSize: '12px',
}
