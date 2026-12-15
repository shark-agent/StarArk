import type { AgentThread } from '../types/agent'

/**
 * Format a thread into a clean Markdown document for sharing or archiving.
 */
export function formatThreadAsMarkdown(thread: AgentThread): string {
  const lines: string[] = []
  lines.push(`# ${thread.title || '新对话'}`)
  lines.push('')
  lines.push(`- **项目**: \`${thread.repoName || '未绑定项目'}\` (\`${thread.branch || 'main'}\`)`)
  lines.push(`- **路径**: \`${thread.repoPath || '-'}\``)
  lines.push(`- **更新时间**: ${thread.updatedAt}`)
  lines.push(`- **状态**: ${thread.archived ? '已归档' : thread.applied ? '已应用变更' : thread.files.length > 0 ? '待审阅写入' : '对话中'}`)
  lines.push('')
  lines.push('---')
  lines.push('')

  for (const m of thread.messages) {
    lines.push(m.role === 'user' ? `### 👤 开发者 (${m.time || '-'})` : `### 🤖 Agent (${m.time || '-'})`)
    if (m.skillName) lines.push(`> 使用技能：\`/${m.skillName}\``)
    if (m.mentionedFiles?.length) lines.push(`> 引用文件：${m.mentionedFiles.map((f) => `\`@${f}\``).join(' ')}`)
    lines.push('')
    if (m.content) {
      lines.push(m.content)
      lines.push('')
    }
    if (m.traces?.length) {
      lines.push('<details><summary>执行轨迹（' + m.traces.length + ' 步）</summary>')
      lines.push('')
      for (const tr of m.traces) {
        lines.push(`- [${tr.status}] **${tr.label}** \`${tr.detail}\`${typeof tr.durationMs === 'number' ? ` (${tr.durationMs}ms)` : ''}`)
      }
      lines.push('')
      lines.push('</details>')
      lines.push('')
    }
    if (m.evidence?.length) {
      for (const ev of m.evidence) {
        lines.push(`> 实证命令：\`${ev.command}\` → ${ev.ok ? '通过' : `失败 (exitCode=${ev.exitCode})`} · ${ev.durationMs}ms`)
      }
      lines.push('')
    }
    if (m.error) {
      lines.push(`> ⚠️ 异常：${m.error}`)
      lines.push('')
    }
  }

  if (thread.files.length > 0) {
    lines.push('---')
    lines.push('')
    lines.push(`## 变更文件 (${thread.files.length})`)
    lines.push('')
    for (const f of thread.files) {
      lines.push(`### \`${f.file}\` (${f.badge})`)
      lines.push('```diff')
      for (const dl of f.lines.slice(0, 120)) {
        const prefix = dl.type === 'add' ? '+' : dl.type === 'del' ? '-' : ' '
        lines.push(`${prefix}${dl.text}`)
      }
      lines.push('```')
      lines.push('')
    }
  }

  return lines.join('\n')
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export function downloadThreadMarkdown(thread: AgentThread): void {
  const slug = (thread.title || 'thread').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40)
  triggerDownload(`${slug}.md`, formatThreadAsMarkdown(thread), 'text/markdown;charset=utf-8')
}

export function downloadThreadJson(thread: AgentThread): void {
  const slug = (thread.title || 'thread').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 40)
  triggerDownload(`${slug}.starark.json`, JSON.stringify(thread, null, 2), 'application/json;charset=utf-8')
}
