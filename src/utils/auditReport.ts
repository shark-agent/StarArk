import type { AuditLog } from '../types/agent'

export interface AuditReportEntry {
  taskNo: string
  log: AuditLog
}

/** 使用字段白名单，不序列化设置、源码、路径或可能包含凭据的自由文本。 */
export function buildAuditReport(entries: readonly AuditReportEntry[], exportedAt = new Date()) {
  const events = entries.map(({ taskNo, log }) => ({
    taskNo: /^#\d+$/.test(taskNo) ? taskNo : '未提供',
    id: log.id,
    time: log.time,
    kind: log.kind,
  }))

  return {
    schemaVersion: 1,
    application: 'StarArk',
    exportedAt: exportedAt.toISOString(),
    scope: '全部已保留任务的审计事件元数据',
    privacy: '不包含事件标题、描述、操作者、项目路径、源码、任务指令或模型设置。事件时间沿用原记录，不推断日期。',
    eventCount: events.length,
    taskCount: new Set(events.map((event) => event.taskNo)).size,
    events,
  }
}

export function downloadAuditReport(entries: readonly AuditReportEntry[]): void {
  const report = buildAuditReport(entries)
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  try {
    link.href = url
    link.download = `starark-audit-${report.exportedAt.replace(/[:.]/g, '-')}.json`
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    // 等待下载开始后释放临时 URL。
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
