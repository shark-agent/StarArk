import type { Skill } from '../types/agent'

export interface RuleFinding {
  id: string
  skillId: string
  skillName: string
  field: 'constraints' | 'promptTemplate'
  sentence: string
  category: 'automatable' | 'filler' | 'duplicate'
  reason: string
}

export interface RuleAuditSummary {
  findings: RuleFinding[]
  totalChars: number
  savableChars: number
  savedPct: number
}

const AUTOMATABLE_RE = /(不要用\s*any|禁止\s*any|@ts-ignore|未使用变量|unused|缩进|分号|格式规范|代码风格|eslint|prettier|类型检查|类型报错)/i
const FILLER_RE = /^(?:请)?(?:保持代码整洁|写高质量代码|遵循最佳实践|注意安全|代码优雅|仔细检查|认真分析|高可用|确保稳定)$/

function splitClauses(text: string): string[] {
  return text
    .split(/[。；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function auditSkillsAndRules(skills: Skill[], defaultTestCmd: string): RuleAuditSummary {
  const findings: RuleFinding[] = []
  let totalChars = 0
  const seen = new Map<string, string>()

  for (const sk of skills) {
    if (!sk.enabled) continue
    totalChars += sk.constraints.length + sk.promptTemplate.length

    const clauses = splitClauses(sk.constraints)
    clauses.forEach((c, idx) => {
      const id = `${sk.id}-c-${idx}`
      const norm = c.toLowerCase().replace(/\s+/g, '')
      if (seen.has(norm)) {
        findings.push({
          id,
          skillId: sk.id,
          skillName: sk.name,
          field: 'constraints',
          sentence: c,
          category: 'duplicate',
          reason: `与「${seen.get(norm)}」中的约束重复，精简后不影响效果。`,
        })
        return
      }
      seen.set(norm, sk.name)

      if (AUTOMATABLE_RE.test(c)) {
        findings.push({
          id,
          skillId: sk.id,
          skillName: sk.name,
          field: 'constraints',
          sentence: c,
          category: 'automatable',
          reason: `可交给本地硬检查（${defaultTestCmd || 'tsc / lint'}，0 Token），无需每次放进 Prompt。`,
        })
      } else if (FILLER_RE.test(c) || c.length <= 5) {
        findings.push({
          id,
          skillId: sk.id,
          skillName: sk.name,
          field: 'constraints',
          sentence: c,
          category: 'filler',
          reason: '空洞套话会占用上下文且不提供可执行标准，建议清理。',
        })
      }
    })
  }

  const savableChars = findings.reduce((sum, f) => sum + f.sentence.length + 1, 0)
  const savedPct = totalChars > 0 ? Math.min(95, Math.round((savableChars / totalChars) * 100)) : 0
  return { findings, totalChars, savableChars, savedPct }
}

export function applyRuleCleanup(skills: Skill[], selectedIds: Set<string>, findings: RuleFinding[]): Skill[] {
  const bySkill = new Map<string, Set<string>>()
  for (const f of findings) {
    if (!selectedIds.has(f.id)) continue
    if (!bySkill.has(f.skillId)) bySkill.set(f.skillId, new Set())
    bySkill.get(f.skillId)!.add(f.sentence)
  }

  return skills.map((sk) => {
    const removeSet = bySkill.get(sk.id)
    if (!removeSet) return sk
    const kept = splitClauses(sk.constraints).filter((c) => !removeSet.has(c))
    return {
      ...sk,
      constraints: kept.length > 0 ? `${kept.join('；')}。` : '',
    }
  })
}
