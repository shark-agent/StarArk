import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, ChevronsDownUp, ChevronsUpDown, Crosshair, ExternalLink } from 'lucide-react'
import type { DiffFile, FileEditPayload, TaskVariant } from '../types/agent'
import { computeAnnotatedFileLines, type AnnotatedDiffLine } from '../utils/diff'
import { Tooltip } from './ui/Tooltip'
import { useI18n } from '../i18n'

const tabs = ['diff', 'before', 'after'] as const
type Tab = (typeof tabs)[number]

const CONTEXT_LINES = 3
const MIN_GAP_TO_COLLAPSE = 3

interface Props {
  files: DiffFile[]
  fileEdits?: FileEditPayload[]
  fontSize?: string
  variants?: TaskVariant[]
  activeVariantIdx?: number
  onSelectVariant?: (idx: number) => void
  onOpenIde?: (file: string, line: number) => void
  ideName?: string
}

type DiffRenderItem =
  | { kind: 'line'; idx: number; line: AnnotatedDiffLine; blockIdx?: number }
  | { kind: 'gap'; id: string; startIdx: number; endIdx: number; startLine: number; endLine: number; count: number }

interface ChangeAnchor {
  blockIdx: number
  diffIdx: number
  lineNo: number
}

function fallbackAnnotatedLines(diff: DiffFile): AnnotatedDiffLine[] {
  let oldNo = diff.startLine
  let newNo = diff.startLine
  return diff.lines.map((l) => {
    if (l.type === 'del') return { type: 'del', text: l.text, oldLine: oldNo++ }
    if (l.type === 'add') return { type: 'add', text: l.text, newLine: newNo++ }
    return { type: 'ctx', text: l.text, oldLine: oldNo++, newLine: newNo++ }
  })
}

export default function DiffViewer({
  files,
  fileEdits,
  fontSize = '12px',
  variants,
  activeVariantIdx = 0,
  onSelectVariant,
  onOpenIde,
  ideName = 'Cursor',
}: Props) {
  const { t } = useI18n()
  const [fileIdx, setFileIdx] = useState(0)
  const [tab, setTab] = useState<Tab>('diff')
  const [expandAllCtx, setExpandAllCtx] = useState(false)
  const [expandedGaps, setExpandedGaps] = useState<Record<string, boolean>>({})
  const [fullHeight, setFullHeight] = useState(false)
  const [activeChangeIdx, setActiveChangeIdx] = useState(0)

  const scrollBoxRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map())

  useEffect(() => {
    setFileIdx(0)
    setTab('diff')
    setExpandAllCtx(false)
    setExpandedGaps({})
    setFullHeight(false)
    setActiveChangeIdx(0)
  }, [files])

  useEffect(() => {
    setExpandAllCtx(false)
    setExpandedGaps({})
    setActiveChangeIdx(0)
  }, [fileIdx, activeVariantIdx])

  useEffect(() => {
    setActiveChangeIdx(0)
  }, [tab])

  const diff = files[fileIdx] ?? files[0]
  const matchedEdit = useMemo(
    () => (diff ? fileEdits?.find((e) => e.file === diff.file) : undefined),
    [fileEdits, diff?.file],
  )

  const annotatedLines = useMemo<AnnotatedDiffLine[]>(() => {
    if (!diff) return []
    if (matchedEdit) {
      if (matchedEdit.isNew) {
        return matchedEdit.patchedContent
          .replace(/\r\n/g, '\n')
          .split('\n')
          .map((text, i) => ({ type: 'add' as const, text, newLine: i + 1 }))
      }
      return computeAnnotatedFileLines(matchedEdit.originalContent, matchedEdit.patchedContent)
    }
    return fallbackAnnotatedLines(diff)
  }, [diff, matchedEdit])

  // Identify contiguous change blocks across annotatedLines
  const blockRanges = useMemo(() => {
    const blocks: { start: number; end: number }[] = []
    let i = 0
    while (i < annotatedLines.length) {
      if (annotatedLines[i].type !== 'ctx') {
        const start = i
        while (i < annotatedLines.length && annotatedLines[i].type !== 'ctx') i++
        blocks.push({ start, end: i - 1 })
      } else {
        i++
      }
    }
    return blocks
  }, [annotatedLines])

  const lineToBlock = useMemo(() => {
    const map = new Map<number, number>()
    blockRanges.forEach((b, idx) => {
      for (let k = b.start; k <= b.end; k++) map.set(k, idx)
    })
    return map
  }, [blockRanges])

  // Build collapsed vs expanded items for 差异比对
  const diffItems = useMemo<{ items: DiffRenderItem[]; gapCount: number }>(() => {
    if (annotatedLines.length === 0) return { items: [], gapCount: 0 }
    if (expandAllCtx || blockRanges.length === 0) {
      return {
        items: annotatedLines.map((line, idx) => ({ kind: 'line' as const, idx, line, blockIdx: lineToBlock.get(idx) })),
        gapCount: 0,
      }
    }

    const visible = new Array<boolean>(annotatedLines.length).fill(false)
    for (const b of blockRanges) {
      const from = Math.max(0, b.start - CONTEXT_LINES)
      const to = Math.min(annotatedLines.length - 1, b.end + CONTEXT_LINES)
      for (let k = from; k <= to; k++) visible[k] = true
    }

    const items: DiffRenderItem[] = []
    let gapCount = 0
    let i = 0
    while (i < annotatedLines.length) {
      if (visible[i]) {
        items.push({ kind: 'line', idx: i, line: annotatedLines[i], blockIdx: lineToBlock.get(i) })
        i++
        continue
      }
      const start = i
      while (i < annotatedLines.length && !visible[i]) i++
      const end = i - 1
      const count = end - start + 1
      const gapId = `${start}-${end}`
      if (count < MIN_GAP_TO_COLLAPSE || expandedGaps[gapId]) {
        for (let k = start; k <= end; k++) {
          items.push({ kind: 'line', idx: k, line: annotatedLines[k], blockIdx: lineToBlock.get(k) })
        }
      } else {
        gapCount++
        const startLine = annotatedLines[start].newLine ?? annotatedLines[start].oldLine ?? start + 1
        const endLine = annotatedLines[end].newLine ?? annotatedLines[end].oldLine ?? end + 1
        items.push({ kind: 'gap', id: gapId, startIdx: start, endIdx: end, startLine, endLine, count })
      }
    }
    return { items, gapCount }
  }, [annotatedLines, blockRanges, expandAllCtx, expandedGaps, lineToBlock])

  // Rows + change anchors for 修改前 / 修改后
  const sideView = useMemo(() => {
    const mode = tab === 'before' ? 'before' : tab === 'after' ? 'after' : 'diff'
    if (mode === 'diff') {
      const anchors: ChangeAnchor[] = blockRanges.map((b, blockIdx) => ({
        blockIdx,
        diffIdx: b.start,
        lineNo: annotatedLines[b.start]?.newLine ?? annotatedLines[b.start]?.oldLine ?? b.start + 1,
      }))
      return { rows: [] as { idx: number; line: AnnotatedDiffLine; blockIdx?: number; anchorOnly?: boolean }[], anchors }
    }

    const rows: { idx: number; line: AnnotatedDiffLine; blockIdx?: number; anchorOnly?: boolean }[] = []
    const anchors: ChangeAnchor[] = []
    const targetType = mode === 'before' ? 'del' : 'add'
    const skipType = mode === 'before' ? 'add' : 'del'

    const idxToRow = new Map<number, number>()
    annotatedLines.forEach((line, idx) => {
      if (line.type === skipType) return
      const rowPos = rows.length
      idxToRow.set(idx, rowPos)
      rows.push({ idx, line, blockIdx: lineToBlock.get(idx) })
    })

    blockRanges.forEach((b, blockIdx) => {
      let targetIdx = -1
      for (let k = b.start; k <= b.end; k++) {
        if (annotatedLines[k].type === targetType) {
          targetIdx = k
          break
        }
      }
      if (targetIdx >= 0) {
        const rowPos = idxToRow.get(targetIdx)
        if (rowPos !== undefined) {
          const ln = rows[rowPos].line
          anchors.push({
            blockIdx,
            diffIdx: rowPos,
            lineNo: (mode === 'before' ? ln.oldLine : ln.newLine) ?? rowPos + 1,
          })
        }
      } else {
        // Pure insertion in 修改前, or pure deletion in 修改后: anchor onto closest kept row
        let fallbackIdx = -1
        for (let k = b.start - 1; k >= 0; k--) {
          if (idxToRow.has(k)) { fallbackIdx = k; break }
        }
        if (fallbackIdx < 0) {
          for (let k = b.end + 1; k < annotatedLines.length; k++) {
            if (idxToRow.has(k)) { fallbackIdx = k; break }
          }
        }
        if (fallbackIdx >= 0) {
          const rowPos = idxToRow.get(fallbackIdx)!
          rows[rowPos] = { ...rows[rowPos], blockIdx, anchorOnly: true }
          const ln = rows[rowPos].line
          anchors.push({
            blockIdx,
            diffIdx: rowPos,
            lineNo: (mode === 'before' ? ln.oldLine : ln.newLine) ?? rowPos + 1,
          })
        }
      }
    })

    return { rows, anchors }
  }, [tab, annotatedLines, blockRanges, lineToBlock])

  const anchors = sideView.anchors
  const safeAnchorIdx = anchors.length > 0 ? Math.min(activeChangeIdx, anchors.length - 1) : 0
  const activeAnchor = anchors[safeAnchorIdx]

  // Auto-locate to changed lines when switching tabs (especially 修改前 / 修改后), files, or stepping anchors
  const scrollToAnchor = (anchor?: ChangeAnchor) => {
    if (!anchor) return
    const box = scrollBoxRef.current
    const el = rowRefs.current.get(anchor.diffIdx)
    if (!box || !el) return
    const targetTop = Math.max(0, el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2)
    box.scrollTo({ top: targetTop, behavior: 'smooth' })
  }

  useEffect(() => {
    if (!activeAnchor) return
    const raf = window.requestAnimationFrame(() => scrollToAnchor(activeAnchor))
    return () => window.cancelAnimationFrame(raf)
  }, [tab, fileIdx, activeVariantIdx, activeChangeIdx, expandAllCtx, fullHeight, files])

  if (!diff) return null
  const del = annotatedLines.filter((l) => l.type === 'del').length
  const add = annotatedLines.filter((l) => l.type === 'add').length
  const totalContentRows = tab === 'diff' ? diffItems.items.length : sideView.rows.length
  const isOverflowing = totalContentRows > 16

  const stepAnchor = (delta: number) => {
    if (anchors.length === 0) return
    const next = (safeAnchorIdx + delta + anchors.length) % anchors.length
    setActiveChangeIdx(next)
    window.requestAnimationFrame(() => scrollToAnchor(anchors[next]))
  }

  rowRefs.current.clear()

  return (
    <section className="border border-slate-200 rounded-xl overflow-hidden bg-white">
      {variants && variants.length > 1 && onSelectVariant && (
        <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-semibold text-slate-500">{t('diff.abCompare')}</span>
          {variants.map((v, idx) => (
            <button
              key={v.id}
              onClick={() => onSelectVariant(idx)}
              className={`px-2.5 h-7 rounded-md text-xs font-medium transition whitespace-nowrap ${
                idx === activeVariantIdx
                  ? 'bg-[#4268E8] text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}

      <div className="px-3 pt-2.5 flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {files.map((f, i) => (
            <button
              key={f.file}
              onClick={() => setFileIdx(i)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono transition shrink-0 ${
                i === fileIdx ? 'bg-[#EEF2FF] text-[#4268E8] font-semibold ring-1 ring-[#C7D2FE]' : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              <span>{f.file}</span>
              <span className={`text-[10px] px-1 rounded ${i === fileIdx ? 'bg-white text-[#4268E8]' : 'text-slate-400'}`}>{f.badge}</span>
            </button>
          ))}
        </div>
        {onOpenIde && (
          <button
            type="button"
            onClick={() => onOpenIde(diff.file, activeAnchor?.lineNo ?? diff.startLine)}
            className="h-7 px-2.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <ExternalLink size={11} /> {t('diff.openInIde', { ide: ideName })}
          </button>
        )}
      </div>

      <div className="flex items-center px-4 mt-2 border-b border-slate-200 gap-2 flex-wrap">
        <div className="flex items-end">
          {tabs.map((tabId) => (
            <button
              key={tabId}
              onClick={() => setTab(tabId)}
              className={`mr-5 pb-2 text-xs -mb-px border-b-2 transition whitespace-nowrap ${
                tab === tabId ? 'border-[#4268E8] text-[#4268E8] font-semibold' : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              {tabId === 'diff' ? t('diff.tabDiff') : tabId === 'before' ? t('diff.tabBefore') : t('diff.tabAfter')}
            </button>
          ))}
        </div>

        <div className="ml-auto pb-1.5 flex items-center gap-2 flex-wrap">
          {anchors.length > 0 && (
            <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600">
              <Tooltip content={t('diff.locateTip')}>
                <button
                  type="button"
                  onClick={() => scrollToAnchor(activeAnchor)}
                  className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                >
                  <Crosshair size={11} className="text-blue-600 shrink-0" />
                  <span>
                    {tab === 'diff' ? t('diff.changeLabel') : t('diff.locatedLabel')} {safeAnchorIdx + 1}/{anchors.length} · L{activeAnchor?.lineNo}
                  </span>
                </button>
              </Tooltip>
              {anchors.length > 1 && (
                <>
                  <button type="button" onClick={() => stepAnchor(-1)} aria-label={t('diff.prevChange')} className="p-0.5 rounded hover:bg-slate-200">
                    <ChevronUp size={12} />
                  </button>
                  <button type="button" onClick={() => stepAnchor(1)} aria-label={t('diff.nextChange')} className="p-0.5 rounded hover:bg-slate-200">
                    <ChevronDown size={12} />
                  </button>
                </>
              )}
            </div>
          )}

          {tab === 'diff' && (diffItems.gapCount > 0 || expandAllCtx) && (
            <button
              type="button"
              onClick={() => {
                setExpandAllCtx((v) => !v)
                setExpandedGaps({})
              }}
              className="h-6 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
            >
              {expandAllCtx ? <ChevronsDownUp size={11} /> : <ChevronsUpDown size={11} />}
              <span>{expandAllCtx ? t('diff.collapseCtx') : t('diff.expandCtx')}</span>
            </button>
          )}

          {isOverflowing && (
            <button
              type="button"
              onClick={() => setFullHeight((v) => !v)}
              className="h-6 px-2 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-50 whitespace-nowrap"
            >
              {fullHeight ? t('diff.collapseHeight') : t('diff.expandHeight')}
            </button>
          )}

          <span className="text-xs font-mono whitespace-nowrap">
            <span className="text-rose-500">{t('diff.linesDel', { count: del })}</span>, <span className="text-emerald-600">{t('diff.linesAdd', { count: add })}</span>
          </span>
        </div>
      </div>

      <div
        ref={scrollBoxRef}
        className={`relative font-mono leading-[22px] overflow-x-auto py-1 ${fullHeight ? '' : 'max-h-[380px] overflow-y-auto'}`}
        style={{ fontSize }}
      >
        {tab === 'diff'
          ? diffItems.items.map((item) => {
              if (item.kind === 'gap') {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setExpandedGaps((prev) => ({ ...prev, [item.id]: true }))}
                    className="w-full flex items-center justify-center gap-2 py-1 px-3 bg-slate-50/90 hover:bg-blue-50/60 border-y border-slate-100 text-[11px] text-slate-500 hover:text-blue-700 transition font-sans"
                  >
                    <ChevronsUpDown size={12} />
                    <span>{t('diff.collapsedGap', { count: item.count, start: item.startLine, end: item.endLine })}</span>
                  </button>
                )
              }
              const l = item.line
              const lineNo = l.newLine ?? l.oldLine ?? item.idx + 1
              const isActive = activeAnchor && item.blockIdx === activeAnchor.blockIdx
              const bg =
                l.type === 'add'
                  ? 'bg-[#D8F5DE] text-slate-800'
                  : l.type === 'del'
                    ? 'bg-[#FBD9D9] text-slate-800'
                    : 'text-slate-600'
              const sign = l.type === 'add' ? '+' : l.type === 'del' ? '–' : ' '
              return (
                <div
                  key={`${diff.file}-diff-${item.idx}`}
                  ref={(el) => {
                    if (el) rowRefs.current.set(item.idx, el)
                  }}
                  className={`flex px-3 whitespace-pre ${bg} ${isActive && l.type !== 'ctx' ? 'ring-1 ring-inset ring-blue-300/60' : ''}`}
                >
                  <span className="w-8 shrink-0 text-right pr-2.5 text-slate-400 select-none">{lineNo}</span>
                  <span className="w-4 shrink-0 select-none">{sign}</span>
                  <span>{l.text}</span>
                </div>
              )
            })
          : sideView.rows.map((r, rowIdx) => {
              const l = r.line
              const lineNo = tab === 'before' ? (l.oldLine ?? rowIdx + 1) : (l.newLine ?? rowIdx + 1)
              const isChanged = l.type !== 'ctx'
              const isActiveBlock = activeAnchor && r.blockIdx === activeAnchor.blockIdx
              const highlight =
                l.type === 'del'
                  ? 'bg-[#FBD9D9]/80 text-slate-900 border-l-2 border-rose-500'
                  : l.type === 'add'
                    ? 'bg-[#D8F5DE]/85 text-slate-900 border-l-2 border-emerald-500'
                    : r.anchorOnly && isActiveBlock
                      ? 'bg-amber-50/80 text-slate-800 border-l-2 border-amber-400'
                      : 'text-slate-600 border-l-2 border-transparent'
              const sign = l.type === 'del' ? '–' : l.type === 'add' ? '+' : r.anchorOnly && isActiveBlock ? '▸' : ' '
              return (
                <div
                  key={`${diff.file}-${tab}-${rowIdx}`}
                  ref={(el) => {
                    if (el) rowRefs.current.set(rowIdx, el)
                  }}
                  className={`flex px-2.5 whitespace-pre ${highlight} ${isChanged && isActiveBlock ? 'ring-1 ring-inset ring-blue-300/60' : ''}`}
                >
                  <span className="w-8 shrink-0 text-right pr-2.5 text-slate-400 select-none">{lineNo}</span>
                  <span className={`w-4 shrink-0 select-none ${isChanged ? 'font-bold' : ''}`}>{sign}</span>
                  <span>{l.text}</span>
                </div>
              )
            })}
      </div>
    </section>
  )
}
