import { useEffect, useRef } from 'react'
import type { Editor as TiptapEditor } from '@tiptap/react'
import type { TableSplit } from '../lib/pagination'
import './TableSplitOverlay.css'

interface TableSplitOverlayProps {
  editor: TiptapEditor
  tableSplits: TableSplit[]
  /** Same cumulative per-page top offsets the page backdrop uses, so a
   *  fragment lines up exactly with the real page-sheet under it. */
  pageTops: number[]
  marginTopPx: number
  marginLeftPx: number
  marginRightPx: number
  pageWidthPx: number
  /** Position of the table currently containing the cursor, if any — that
   *  one renders as the real, continuously-editable table; every other
   *  split table shows this read-only paginated preview instead. */
  activeTablePos: number | null
}

const HIDDEN_CLASS = 'table-split-source-hidden'

export default function TableSplitOverlay({
  editor,
  tableSplits,
  pageTops,
  marginTopPx,
  marginLeftPx,
  marginRightPx,
  pageWidthPx,
  activeTablePos,
}: TableSplitOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    container.innerHTML = ''
    // Every table this overlay touched last time round needs its
    // hidden-while-previewed class cleared before deciding fresh — a table
    // that no longer needs splitting (content shrank, margins changed)
    // would otherwise stay invisible forever.
    const allTableEls = editor.view.dom.querySelectorAll<HTMLElement>('.tableWrapper')
    allTableEls.forEach((el) => el.classList.remove(HIDDEN_CLASS))

    for (const split of tableSplits) {
      const isActive = split.pos === activeTablePos
      const wrapperEl = editor.view.nodeDOM(split.pos)
      if (!(wrapperEl instanceof HTMLElement)) continue
      if (isActive) continue // real table stays visible and editable as-is

      wrapperEl.classList.add(HIDDEN_CLASS)

      const tableEl = wrapperEl.querySelector('table')
      if (!tableEl) continue
      const colgroup = tableEl.querySelector('colgroup')
      const allRows = Array.from(tableEl.querySelectorAll(':scope > tbody > tr, :scope > tr'))

      const segments: Element[][] = []
      let segmentStart = 0
      for (const rowBreak of split.rowBreaks) {
        segments.push(allRows.slice(segmentStart, rowBreak))
        segmentStart = rowBreak
      }
      segments.push(allRows.slice(segmentStart))

      segments.forEach((rows, segmentIndex) => {
        const pageIndex = split.startPageIndex + segmentIndex
        const top = (pageTops[pageIndex] ?? 0) + marginTopPx

        const fragmentWrap = document.createElement('div')
        fragmentWrap.className = 'table-split-fragment editor-content'
        fragmentWrap.style.top = `${top}px`
        fragmentWrap.style.width = `${pageWidthPx}px`
        fragmentWrap.style.paddingLeft = `${marginLeftPx}px`
        fragmentWrap.style.paddingRight = `${marginRightPx}px`
        fragmentWrap.style.boxSizing = 'border-box'
        fragmentWrap.title = 'Click to edit this table'

        const fragmentTable = document.createElement('table')
        if (colgroup) fragmentTable.appendChild(colgroup.cloneNode(true))
        const tbody = document.createElement('tbody')
        rows.forEach((row) => tbody.appendChild(row.cloneNode(true)))
        fragmentTable.appendChild(tbody)
        fragmentWrap.appendChild(fragmentTable)

        fragmentWrap.addEventListener('mousedown', (e) => {
          e.preventDefault()
          editor.commands.focus()
          editor.commands.setTextSelection(split.pos + 1)
        })

        container.appendChild(fragmentWrap)
      })
    }

    return () => {
      allTableEls.forEach((el) => el.classList.remove(HIDDEN_CLASS))
    }
  }, [editor, tableSplits, pageTops, marginTopPx, marginLeftPx, marginRightPx, pageWidthPx, activeTablePos])

  return <div className="table-split-overlay" ref={containerRef} />
}
