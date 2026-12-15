import type { DiffLine } from '../types/agent'

export interface AnnotatedDiffLine {
  type: 'add' | 'del' | 'ctx'
  text: string
  oldLine?: number
  newLine?: number
}

/**
 * Compute full-file annotated diff lines (with 1-based oldLine/newLine numbers)
 * so DiffViewer can collapse unchanged context by default and auto-locate edits.
 */
export function computeAnnotatedFileLines(original: string, updated: string): AnnotatedDiffLine[] {
  const a = original.replace(/\r\n/g, '\n').split('\n')
  const b = updated.replace(/\r\n/g, '\n').split('\n')

  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++
  }

  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++
  }

  const out: AnnotatedDiffLine[] = []
  let oldNo = 1
  let newNo = 1

  for (let i = 0; i < prefix; i++) {
    out.push({ type: 'ctx', text: a[i], oldLine: oldNo++, newLine: newNo++ })
  }

  const aMid = a.slice(prefix, a.length - suffix)
  const bMid = b.slice(prefix, b.length - suffix)

  if (aMid.length * bMid.length <= 40000) {
    const m = aMid.length
    const n = bMid.length
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = aMid[i] === bMid[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        out.push({ type: 'ctx', text: aMid[i], oldLine: oldNo++, newLine: newNo++ })
        i++
        j++
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        out.push({ type: 'del', text: aMid[i], oldLine: oldNo++ })
        i++
      } else {
        out.push({ type: 'add', text: bMid[j], newLine: newNo++ })
        j++
      }
    }
    while (i < m) out.push({ type: 'del', text: aMid[i++], oldLine: oldNo++ })
    while (j < n) out.push({ type: 'add', text: bMid[j++], newLine: newNo++ })
  } else {
    for (const text of aMid) out.push({ type: 'del', text, oldLine: oldNo++ })
    for (const text of bMid) out.push({ type: 'add', text, newLine: newNo++ })
  }

  for (let i = a.length - suffix; i < a.length; i++) {
    out.push({ type: 'ctx', text: a[i], oldLine: oldNo++, newLine: newNo++ })
  }

  return out
}

/**
 * Compute a focused line diff with surrounding context lines between original and updated text.
 */
export function computeLineDiff(original: string, updated: string, contextLines = 3): { startLine: number; lines: DiffLine[] } {
  const a = original.replace(/\r\n/g, '\n').split('\n')
  const b = updated.replace(/\r\n/g, '\n').split('\n')

  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++
  }

  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++
  }

  const aMid = a.slice(prefix, a.length - suffix)
  const bMid = b.slice(prefix, b.length - suffix)

  if (aMid.length === 0 && bMid.length === 0) {
    return {
      startLine: 1,
      lines: a.slice(0, Math.min(12, a.length)).map((text) => ({ type: 'ctx' as const, text })),
    }
  }

  const ctxStart = Math.max(0, prefix - contextLines)
  const ctxEnd = Math.min(a.length, a.length - suffix + contextLines)

  const lines: DiffLine[] = []
  for (let i = ctxStart; i < prefix; i++) {
    lines.push({ type: 'ctx', text: a[i] })
  }

  // LCS inside the changed middle window when small enough, else direct del/add
  if (aMid.length * bMid.length <= 40000) {
    const m = aMid.length
    const n = bMid.length
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = aMid[i] === bMid[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        lines.push({ type: 'ctx', text: aMid[i] })
        i++
        j++
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        lines.push({ type: 'del', text: aMid[i] })
        i++
      } else {
        lines.push({ type: 'add', text: bMid[j] })
        j++
      }
    }
    while (i < m) lines.push({ type: 'del', text: aMid[i++] })
    while (j < n) lines.push({ type: 'add', text: bMid[j++] })
  } else {
    for (const text of aMid) lines.push({ type: 'del', text })
    for (const text of bMid) lines.push({ type: 'add', text })
  }

  for (let i = a.length - suffix; i < ctxEnd; i++) {
    lines.push({ type: 'ctx', text: a[i] })
  }

  return { startLine: ctxStart + 1, lines }
}
