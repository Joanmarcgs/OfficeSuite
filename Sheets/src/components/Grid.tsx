import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type { RibbonTabId } from './Ribbon'
import type { CsvSource } from '../App'
import { cellKey, colToLetters } from '../lib/formulaEngine'
import {
  cumulativeSize,
  formatCellValue,
  makeBlankSheet,
  parseMergeRange,
  recalcSheet,
  type BorderStyle,
  type CellStyle,
  type SheetData,
  type WorkbookData,
} from '../lib/workbook'
import { deleteColumn, deleteRow, insertColumn, insertRow, nextSheetName } from '../lib/sheetOps'
import { parseDelimited, type DelimiterMode } from '../lib/delimitedImport'
import { APP_VERSION, APP_BUILD } from '../lib/version'
import ChangelogModal from './ChangelogModal'
import GridContextMenu from './GridContextMenu'
import StatusBar from './StatusBar'
import './Grid.css'

// Escapes a cell's raw text for the clipboard's tab-separated format —
// wraps in quotes (doubling any embedded quotes) whenever the value itself
// contains a tab, newline, or quote, so copy/paste round-trips exactly and
// stays compatible with pasting into/from real spreadsheet apps.
function escapeForClipboard(raw: string): string {
  if (raw.includes('\t') || raw.includes('\n') || raw.includes('"')) {
    return `"${raw.replace(/"/g, '""')}"`
  }
  return raw
}

const BORDER_WIDTH_PX: Record<BorderStyle['style'], number> = { thin: 1, medium: 2, thick: 3 }

function borderCss(side: BorderStyle | undefined): string | undefined {
  if (!side) return undefined
  return `${BORDER_WIDTH_PX[side.style]}px solid ${side.color ?? '#000000'}`
}

const VERTICAL_ALIGN_CSS: Record<NonNullable<CellStyle['verticalAlign']>, string> = {
  top: 'flex-start',
  middle: 'center',
  bottom: 'flex-end',
}

interface MergeInfo {
  colSpan: number
  rowSpan: number
}

// Merges are stored as flat "A1:C3" range strings; render needs, per sheet,
// both "is this cell the top-left of a merge (and if so, how big)" and "is
// this cell covered by some other merge (and so shouldn't render at all)".
function buildMergeLookups(merges: string[] | undefined): {
  mergeByTopLeft: Map<string, MergeInfo>
  covered: Set<string>
} {
  const mergeByTopLeft = new Map<string, MergeInfo>()
  const covered = new Set<string>()
  for (const range of merges ?? []) {
    const bounds = parseMergeRange(range)
    if (!bounds) continue
    const { startCol, startRow, endCol, endRow } = bounds
    mergeByTopLeft.set(cellKey(startCol, startRow), { colSpan: endCol - startCol + 1, rowSpan: endRow - startRow + 1 })
    for (let c = startCol; c <= endCol; c++) {
      for (let r = startRow; r <= endRow; r++) {
        if (c === startCol && r === startRow) continue
        covered.add(cellKey(c, r))
      }
    }
  }
  return { mergeByTopLeft, covered }
}

interface GridProps {
  workbook: WorkbookData
  onWorkbookChange: (workbook: WorkbookData) => void
  activeTab: RibbonTabId
  csvSource: CsvSource | null
  onDelimiterChange: (mode: DelimiterMode, custom: string) => void
}

const DELIMITER_OPTIONS: { value: DelimiterMode; label: string }[] = [
  { value: 'raw', label: 'Raw (one column, unsplit)' },
  { value: 'comma', label: 'Comma' },
  { value: 'tab', label: 'Tab' },
  { value: 'semicolon', label: 'Semicolon' },
  { value: 'custom', label: 'Custom…' },
]

interface Pos {
  col: number
  row: number
}

const DEFAULT_CELL_WIDTH = 90
const DEFAULT_ROW_HEIGHT = 24
const HEADER_ROW_HEIGHT = 24
const ROW_HEADER_WIDTH = 46
const MIN_COL_WIDTH = 24
const MIN_ROW_HEIGHT = 14

const NUMBER_FORMATS: { value: CellStyle['numberFormat'] | 'general'; label: string }[] = [
  { value: 'general', label: 'General' },
  { value: 'number', label: 'Number' },
  { value: 'currency', label: 'Currency' },
  { value: 'percent', label: 'Percent' },
]

export default function Grid({ workbook, onWorkbookChange, activeTab, csvSource, onDelimiterChange }: GridProps) {
  const sheet = workbook.sheets.find((s) => s.id === workbook.activeSheetId) ?? workbook.sheets[0]

  const colWidths = useMemo(
    () => Array.from({ length: sheet.colCount }, (_, c) => sheet.colWidths?.[c] ?? DEFAULT_CELL_WIDTH),
    [sheet.colCount, sheet.colWidths],
  )
  const rowHeights = useMemo(
    () => Array.from({ length: sheet.rowCount }, (_, r) => sheet.rowHeights?.[r] ?? DEFAULT_ROW_HEIGHT),
    [sheet.rowCount, sheet.rowHeights],
  )
  const { mergeByTopLeft, covered: coveredByMerge } = useMemo(() => buildMergeLookups(sheet.merges), [sheet.merges])

  const [selAnchor, setSelAnchor] = useState<Pos>({ col: 0, row: 0 })
  const [selFocus, setSelFocus] = useState<Pos>({ col: 0, row: 0 })
  const [isEditing, setIsEditing] = useState(false)
  const [editValue, setEditValue] = useState('')
  const [showChangelog, setShowChangelog] = useState(false)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [resize, setResize] = useState<{ type: 'col' | 'row'; index: number; startPos: number; startSize: number; currentSize: number } | null>(
    null,
  )
  const draggingRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const formulaInputRef = useRef<HTMLInputElement>(null)
  const gridScrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSelAnchor({ col: 0, row: 0 })
    setSelFocus({ col: 0, row: 0 })
    setIsEditing(false)
  }, [sheet.id])

  // Editing can be started from either the formula bar (already focused by
  // the user's own click on it) or the grid (keyboard/double-click) — only
  // steal focus to the cell's inline input in the latter case. Without this
  // check, starting an edit via the formula bar would immediately yank
  // focus away from it, making it impossible to actually type there.
  // Cursor goes to the END of the text, not select-all: selecting the
  // single character just typed (when editing starts from a keystroke)
  // meant the very next keystroke replaced it instead of appending.
  useEffect(() => {
    if (!isEditing) return
    if (document.activeElement === formulaInputRef.current) return
    const el = inputRef.current
    if (!el) return
    el.focus()
    const len = el.value.length
    el.setSelectionRange(len, len)
  }, [isEditing])

  useEffect(() => {
    const onUp = () => {
      draggingRef.current = false
    }
    window.addEventListener('pointerup', onUp)
    return () => window.removeEventListener('pointerup', onUp)
  }, [])

  const activeKey = cellKey(selFocus.col, selFocus.row)
  const activeCell = sheet.cells[activeKey]

  const selMinCol = Math.min(selAnchor.col, selFocus.col)
  const selMaxCol = Math.max(selAnchor.col, selFocus.col)
  const selMinRow = Math.min(selAnchor.row, selFocus.row)
  const selMaxRow = Math.max(selAnchor.row, selFocus.row)

  const clampPos = useCallback(
    (p: Pos): Pos => ({
      col: Math.max(0, Math.min(sheet.colCount - 1, p.col)),
      row: Math.max(0, Math.min(sheet.rowCount - 1, p.row)),
    }),
    [sheet.colCount, sheet.rowCount],
  )

  const updateSheet = useCallback(
    (updater: (s: SheetData) => SheetData) => {
      const nextSheet = updater(sheet)
      onWorkbookChange({
        ...workbook,
        sheets: workbook.sheets.map((s) => (s.id === nextSheet.id ? nextSheet : s)),
      })
    },
    [sheet, workbook, onWorkbookChange],
  )

  const commitEdit = useCallback(
    (key: string, raw: string) => {
      updateSheet((s) =>
        recalcSheet({
          ...s,
          cells: { ...s.cells, [key]: { ...(s.cells[key] ?? { raw: '', value: null }), raw } },
        }),
      )
    },
    [updateSheet],
  )

  const startEditing = (initialValue?: string) => {
    setIsEditing(true)
    setEditValue(initialValue ?? activeCell?.raw ?? '')
  }

  const finishEditing = (commit: boolean, moveTo?: Pos) => {
    if (isEditing && commit) commitEdit(activeKey, editValue)
    setIsEditing(false)
    setEditValue('')
    if (moveTo) {
      const clamped = clampPos(moveTo)
      setSelAnchor(clamped)
      setSelFocus(clamped)
    }
  }

  const moveSelection = (dc: number, dr: number, extend: boolean) => {
    const next = clampPos({ col: selFocus.col + dc, row: selFocus.row + dr })
    setSelFocus(next)
    if (!extend) setSelAnchor(next)
  }

  const clearSelection = () => {
    updateSheet((s) => {
      const cells = { ...s.cells }
      for (let c = selMinCol; c <= selMaxCol; c++) {
        for (let r = selMinRow; r <= selMaxRow; r++) delete cells[cellKey(c, r)]
      }
      return recalcSheet({ ...s, cells })
    })
  }

  const copySelection = async () => {
    const lines: string[] = []
    for (let r = selMinRow; r <= selMaxRow; r++) {
      const cols: string[] = []
      for (let c = selMinCol; c <= selMaxCol; c++) {
        cols.push(escapeForClipboard(sheet.cells[cellKey(c, r)]?.raw ?? ''))
      }
      lines.push(cols.join('\t'))
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
    } catch {
      // Clipboard-write permission denied or unavailable — nothing sensible
      // to do but leave the clipboard unchanged.
    }
  }

  const cutSelection = async () => {
    await copySelection()
    clearSelection()
  }

  const pasteSelection = async () => {
    let text: string
    try {
      text = await navigator.clipboard.readText()
    } catch {
      return
    }
    if (!text) return
    const rows = parseDelimited(text, '\t')
    updateSheet((s) => {
      const cells = { ...s.cells }
      for (let r = 0; r < rows.length; r++) {
        const targetRow = selFocus.row + r
        if (targetRow >= s.rowCount) continue
        for (let c = 0; c < rows[r].length; c++) {
          const targetCol = selFocus.col + c
          if (targetCol >= s.colCount) continue
          const key = cellKey(targetCol, targetRow)
          const raw = rows[r][c]
          if (raw === '') {
            delete cells[key]
            continue
          }
          cells[key] = { ...(cells[key] ?? { raw: '', value: null }), raw }
        }
      }
      return recalcSheet({ ...s, cells })
    })
  }

  const handleCellPointerDown = (pos: Pos, e: ReactPointerEvent) => {
    if (isEditing) finishEditing(true)
    if (e.shiftKey) {
      setSelFocus(pos)
    } else {
      setSelAnchor(pos)
      setSelFocus(pos)
    }
    draggingRef.current = true
  }

  const handleCellPointerEnter = (pos: Pos) => {
    if (draggingRef.current) setSelFocus(pos)
  }

  // Right-clicking a cell already inside the current (possibly multi-cell)
  // selection keeps that selection, so Copy/Cut/Clear apply to all of it —
  // same as Excel. Right-clicking outside it collapses the selection to
  // just that cell first.
  const handleCellContextMenu = (pos: Pos, e: ReactMouseEvent) => {
    e.preventDefault()
    const inSelection = pos.col >= selMinCol && pos.col <= selMaxCol && pos.row >= selMinRow && pos.row <= selMaxRow
    if (!inSelection) {
      setSelAnchor(pos)
      setSelFocus(pos)
    }
    if (isEditing) finishEditing(true)
    setContextMenu({ x: e.clientX, y: e.clientY })
  }

  const handleGridKeyDown = (e: KeyboardEvent) => {
    if (isEditing) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
      copySelection()
      e.preventDefault()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x') {
      cutSelection()
      e.preventDefault()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      pasteSelection()
      e.preventDefault()
      return
    }
    if (e.key === 'ArrowDown') {
      moveSelection(0, 1, e.shiftKey)
      e.preventDefault()
    } else if (e.key === 'ArrowUp') {
      moveSelection(0, -1, e.shiftKey)
      e.preventDefault()
    } else if (e.key === 'ArrowLeft') {
      moveSelection(-1, 0, e.shiftKey)
      e.preventDefault()
    } else if (e.key === 'ArrowRight') {
      moveSelection(1, 0, e.shiftKey)
      e.preventDefault()
    } else if (e.key === 'Tab') {
      moveSelection(e.shiftKey ? -1 : 1, 0, false)
      e.preventDefault()
    } else if (e.key === 'Enter') {
      startEditing()
      e.preventDefault()
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      clearSelection()
      e.preventDefault()
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      startEditing(e.key)
      e.preventDefault()
    }
  }

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      finishEditing(true, { col: selFocus.col, row: selFocus.row + 1 })
      e.preventDefault()
    } else if (e.key === 'Tab') {
      finishEditing(true, { col: selFocus.col + (e.shiftKey ? -1 : 1), row: selFocus.row })
      e.preventDefault()
    } else if (e.key === 'Escape') {
      finishEditing(false)
      e.preventDefault()
    }
  }

  // Applies a style patch to every cell in the current selection. `patch`
  // can read each cell's existing style (used for toggles like Bold, which
  // flip relative to the active cell's current state).
  const applyStyle = (patch: (style: CellStyle | undefined) => Partial<CellStyle>) => {
    updateSheet((s) => {
      const cells = { ...s.cells }
      for (let c = selMinCol; c <= selMaxCol; c++) {
        for (let r = selMinRow; r <= selMaxRow; r++) {
          const key = cellKey(c, r)
          const existing = cells[key] ?? { raw: '', value: null }
          cells[key] = { ...existing, style: { ...existing.style, ...patch(existing.style) } }
        }
      }
      return { ...s, cells }
    })
  }

  const toggleBold = () => applyStyle((style) => ({ bold: !style?.bold }))
  const toggleItalic = () => applyStyle((style) => ({ italic: !style?.italic }))
  const setAlign = (align: CellStyle['align']) => applyStyle(() => ({ align }))
  const setNumberFormat = (value: string) =>
    applyStyle(() => ({ numberFormat: value === 'general' ? undefined : (value as CellStyle['numberFormat']) }))
  const setBg = (bg: string) => applyStyle(() => ({ bg }))
  const setColor = (color: string) => applyStyle(() => ({ color }))

  const switchSheet = (id: string) => onWorkbookChange({ ...workbook, activeSheetId: id })

  const addSheet = () => {
    const newSheet = makeBlankSheet(nextSheetName(workbook.sheets.map((s) => s.name)))
    onWorkbookChange({ ...workbook, sheets: [...workbook.sheets, newSheet], activeSheetId: newSheet.id })
  }

  const renameSheet = (id: string) => {
    const current = workbook.sheets.find((s) => s.id === id)
    if (!current) return
    const name = window.prompt('Sheet name', current.name)
    if (!name || name === current.name) return
    onWorkbookChange({ ...workbook, sheets: workbook.sheets.map((s) => (s.id === id ? { ...s, name } : s)) })
  }

  const deleteSheet = (id: string) => {
    if (workbook.sheets.length <= 1) return
    const remaining = workbook.sheets.filter((s) => s.id !== id)
    const activeSheetId = workbook.activeSheetId === id ? remaining[0].id : workbook.activeSheetId
    onWorkbookChange({ ...workbook, sheets: remaining, activeSheetId })
  }

  const doInsertRow = () => updateSheet((s) => insertRow(s, selFocus.row))
  const doDeleteRow = () => updateSheet((s) => deleteRow(s, selFocus.row))
  const doInsertColumn = () => updateSheet((s) => insertColumn(s, selFocus.col))
  const doDeleteColumn = () => updateSheet((s) => deleteColumn(s, selFocus.col))

  // Column/row resize: a pointer-captured drag on a small handle at the
  // header's edge. The live size only lives in local `resize` state (driving
  // a thin guide line) while dragging — committing every pixel of movement
  // straight into the workbook would re-render the whole grid on every
  // mousemove, which gets janky on a sheet with hundreds of rows. The actual
  // colWidths/rowHeights only get one update, on release.
  const startResize = (type: 'col' | 'row', index: number, e: ReactPointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const startSize = type === 'col' ? colWidths[index] : rowHeights[index]
    const startPos = type === 'col' ? e.clientX : e.clientY
    setResize({ type, index, startPos, startSize, currentSize: startSize })
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }

  const handleResizeMove = (e: ReactPointerEvent) => {
    if (!resize) return
    const pos = resize.type === 'col' ? e.clientX : e.clientY
    const min = resize.type === 'col' ? MIN_COL_WIDTH : MIN_ROW_HEIGHT
    const currentSize = Math.max(min, resize.startSize + (pos - resize.startPos))
    setResize({ ...resize, currentSize })
  }

  const handleResizeEnd = () => {
    if (!resize) return
    const { type, index, currentSize } = resize
    updateSheet((s) =>
      type === 'col'
        ? { ...s, colWidths: { ...s.colWidths, [index]: currentSize } }
        : { ...s, rowHeights: { ...s.rowHeights, [index]: currentSize } },
    )
    setResize(null)
  }

  let selectionCount = 0
  let selectionSum = 0
  let hasNumeric = false
  for (let c = selMinCol; c <= selMaxCol; c++) {
    for (let r = selMinRow; r <= selMaxRow; r++) {
      const v = sheet.cells[cellKey(c, r)]?.value
      if (v === null || v === undefined) continue
      selectionCount++
      if (typeof v === 'number') {
        selectionSum += v
        hasNumeric = true
      }
    }
  }

  return (
    <div className="editor-wrapper">
      {activeTab === 'home' && (
        <div className="toolbar">
          <button type="button" className={activeCell?.style?.bold ? 'toolbar-btn active' : 'toolbar-btn'} onClick={toggleBold} title="Bold">
            B
          </button>
          <button type="button" className={activeCell?.style?.italic ? 'toolbar-btn active' : 'toolbar-btn'} onClick={toggleItalic} title="Italic">
            I
          </button>
          <span className="toolbar-sep" />
          <button type="button" className="toolbar-btn" onClick={() => setAlign('left')} title="Align left">
            ←
          </button>
          <button type="button" className="toolbar-btn" onClick={() => setAlign('center')} title="Align center">
            ↔
          </button>
          <button type="button" className="toolbar-btn" onClick={() => setAlign('right')} title="Align right">
            →
          </button>
          <span className="toolbar-sep" />
          <select
            className="toolbar-select"
            title="Number format"
            value={activeCell?.style?.numberFormat ?? 'general'}
            onChange={(e) => setNumberFormat(e.target.value)}
          >
            {NUMBER_FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
          <span className="toolbar-sep" />
          <input
            type="color"
            className="toolbar-color"
            title="Fill color"
            value={activeCell?.style?.bg ?? '#ffffff'}
            onChange={(e) => setBg(e.target.value)}
          />
          <input
            type="color"
            className="toolbar-color"
            title="Text color"
            value={activeCell?.style?.color ?? '#000000'}
            onChange={(e) => setColor(e.target.value)}
          />
        </div>
      )}
      {activeTab === 'insert' && (
        <div className="toolbar">
          <button type="button" className="toolbar-btn" onClick={doInsertRow}>
            Insert Row
          </button>
          <button type="button" className="toolbar-btn" onClick={doDeleteRow}>
            Delete Row
          </button>
          <span className="toolbar-sep" />
          <button type="button" className="toolbar-btn" onClick={doInsertColumn}>
            Insert Column
          </button>
          <button type="button" className="toolbar-btn" onClick={doDeleteColumn}>
            Delete Column
          </button>
          <span className="toolbar-sep" />
          <button type="button" className="toolbar-btn" onClick={addSheet}>
            New Sheet
          </button>
        </div>
      )}
      {activeTab === 'view' && (
        <div className="toolbar toolbar-placeholder">
          <span>Nothing here yet — View tools (gridlines, freeze panes) may land in a future update.</span>
        </div>
      )}
      {activeTab === 'csv' && csvSource && (
        <div className="toolbar">
          <span className="toolbar-label">Split {csvSource.kind === 'csv' ? 'CSV' : 'TSV'} by:</span>
          <select
            className="toolbar-select"
            value={csvSource.delimiterMode}
            onChange={(e) => onDelimiterChange(e.target.value as DelimiterMode, csvSource.customDelimiter)}
          >
            {DELIMITER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {csvSource.delimiterMode === 'custom' && (
            <input
              type="text"
              className="toolbar-text-input"
              placeholder="Character"
              maxLength={1}
              value={csvSource.customDelimiter}
              onChange={(e) => onDelimiterChange('custom', e.target.value)}
            />
          )}
          <span className="toolbar-sep" />
          <span className="toolbar-hint">
            Re-splits from the original file — any edits made since opening it will be lost.
          </span>
        </div>
      )}
      {activeTab === 'help' && (
        <div className="toolbar toolbar-placeholder">
          <button type="button" className="app-version-badge app-version-badge-button" onClick={() => setShowChangelog(true)} title="View version history">
            OfficeSuite - Sheets v{APP_VERSION} (build {APP_BUILD})
          </button>
        </div>
      )}

      <div className="formula-bar">
        <span className="formula-bar-ref">{activeKey}</span>
        <input
          ref={formulaInputRef}
          className="formula-bar-input"
          value={isEditing ? editValue : (activeCell?.raw ?? '')}
          onFocus={() => {
            if (!isEditing) startEditing()
          }}
          onChange={(e) => setEditValue(e.target.value)}
          onKeyDown={handleInputKeyDown}
          onBlur={() => finishEditing(true)}
        />
      </div>

      <div
        className="grid-scroll"
        ref={gridScrollRef}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
      >
        <div
          className={sheet.showGridLines === false ? 'grid-table no-gridlines' : 'grid-table'}
          style={{
            gridTemplateColumns: `${ROW_HEADER_WIDTH}px ${colWidths.map((w) => `${w}px`).join(' ')}`,
            gridTemplateRows: `${HEADER_ROW_HEIGHT}px ${rowHeights.map((h) => `${h}px`).join(' ')}`,
          }}
        >
          <div className="header-cell grid-corner" style={{ gridColumn: 1, gridRow: 1 }} />
          {Array.from({ length: sheet.colCount }, (_, c) => (
            <div key={`col-${c}`} className="header-cell col-header" style={{ gridColumn: c + 2, gridRow: 1 }}>
              {colToLetters(c)}
              <div
                className="col-resize-handle"
                onPointerDown={(e) => startResize('col', c, e)}
                onPointerMove={handleResizeMove}
                onPointerUp={handleResizeEnd}
              />
            </div>
          ))}
          {Array.from({ length: sheet.rowCount }, (_, r) => (
            <Fragment key={`row-${r}`}>
              <div className="header-cell row-header" style={{ gridColumn: 1, gridRow: r + 2 }}>
                {r + 1}
                <div
                  className="row-resize-handle"
                  onPointerDown={(e) => startResize('row', r, e)}
                  onPointerMove={handleResizeMove}
                  onPointerUp={handleResizeEnd}
                />
              </div>
              {Array.from({ length: sheet.colCount }, (_, c) => {
                const key = cellKey(c, r)
                if (coveredByMerge.has(key)) return null
                const cell = sheet.cells[key]
                const selected = c >= selMinCol && c <= selMaxCol && r >= selMinRow && r <= selMaxRow
                const active = c === selFocus.col && r === selFocus.row
                const style = cell?.style
                const merge = mergeByTopLeft.get(key)
                const displayText = formatCellValue(cell)
                const align = style?.align ?? (typeof cell?.value === 'number' ? 'right' : 'left')
                const editingThisCell = active && isEditing

                // Excel doesn't clip unwrapped text at its own cell boundary —
                // it visually spills into empty neighboring cells (stopping at
                // the first occupied one). Reproduced here by widening the
                // text span's own max-width to cover those empty neighbors,
                // rather than hard-clipping at the cell's own column width.
                let overflowWidthPx: number | null = null
                if (!editingThisCell && !style?.wrapText && !merge && displayText !== '' && align === 'left') {
                  let widthPx = colWidths[c]
                  for (let cc = c + 1; cc < sheet.colCount && cc < c + 40; cc++) {
                    const neighborKey = cellKey(cc, r)
                    if (coveredByMerge.has(neighborKey) || mergeByTopLeft.has(neighborKey)) break
                    const neighbor = sheet.cells[neighborKey]
                    if (neighbor && neighbor.raw !== '') break
                    widthPx += colWidths[cc]
                  }
                  if (widthPx > colWidths[c]) overflowWidthPx = widthPx
                }

                const cellClassName = [
                  'grid-cell',
                  selected && 'selected',
                  active && 'active',
                  cell?.error && 'has-error',
                ]
                  .filter(Boolean)
                  .join(' ')
                const cellStyle: CSSProperties = {
                  gridColumn: merge ? `${c + 2} / span ${merge.colSpan}` : c + 2,
                  gridRow: merge ? `${r + 2} / span ${merge.rowSpan}` : r + 2,
                  overflow: overflowWidthPx ? 'visible' : undefined,
                  fontWeight: style?.bold ? 700 : 400,
                  fontStyle: style?.italic ? 'italic' : 'normal',
                  textDecoration: [style?.underline && 'underline', style?.strike && 'line-through']
                    .filter(Boolean)
                    .join(' ') || undefined,
                  textAlign: align,
                  alignItems: style?.verticalAlign ? VERTICAL_ALIGN_CSS[style.verticalAlign] : undefined,
                  whiteSpace: style?.wrapText ? 'normal' : undefined,
                  fontFamily: style?.fontFamily,
                  fontSize: style?.fontSize ? `${style.fontSize}px` : undefined,
                  background: style?.bg,
                  color: cell?.error ? '#c0392b' : style?.color,
                  borderTop: borderCss(style?.borderTop),
                  borderRight: borderCss(style?.borderRight),
                  borderBottom: borderCss(style?.borderBottom),
                  borderLeft: borderCss(style?.borderLeft),
                }
                return (
                  <div
                    key={`cell-${c}-${r}`}
                    className={cellClassName}
                    style={cellStyle}
                    onPointerDown={(e) => handleCellPointerDown({ col: c, row: r }, e)}
                    onPointerEnter={() => handleCellPointerEnter({ col: c, row: r })}
                    onContextMenu={(e) => handleCellContextMenu({ col: c, row: r }, e)}
                    onDoubleClick={() => {
                      setSelAnchor({ col: c, row: r })
                      setSelFocus({ col: c, row: r })
                      startEditing()
                    }}
                  >
                    {editingThisCell ? (
                      <input
                        ref={inputRef}
                        className="cell-input"
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        onKeyDown={handleInputKeyDown}
                        onBlur={() => finishEditing(true)}
                      />
                    ) : (
                      <span
                        className="cell-value"
                        style={
                          overflowWidthPx
                            ? {
                                width: 'max-content',
                                maxWidth: overflowWidthPx - 8,
                                // .grid-cell is a flex container — without
                                // this, flex-shrink (default: 1) overrides
                                // the width above and squashes the span back
                                // down to fit the narrow cell regardless.
                                flexShrink: 0,
                                position: 'relative',
                                zIndex: 2,
                                textOverflow: 'clip',
                              }
                            : undefined
                        }
                      >
                        {displayText}
                      </span>
                    )}
                  </div>
                )
              })}
            </Fragment>
          ))}
          {(sheet.images ?? []).map((img) => (
            <img
              key={img.id}
              src={img.dataUrl}
              alt=""
              className="grid-image"
              style={{
                left: ROW_HEADER_WIDTH + cumulativeSize(colWidths, img.anchorCol) + img.offsetXPx,
                top: HEADER_ROW_HEIGHT + cumulativeSize(rowHeights, img.anchorRow) + img.offsetYPx,
                width: img.widthPx,
                height: img.heightPx,
              }}
            />
          ))}
          {resize?.type === 'col' && (
            <div
              className="resize-guide resize-guide-col"
              style={{ left: ROW_HEADER_WIDTH + cumulativeSize(colWidths, resize.index) + resize.currentSize }}
            />
          )}
          {resize?.type === 'row' && (
            <div
              className="resize-guide resize-guide-row"
              style={{ top: HEADER_ROW_HEIGHT + cumulativeSize(rowHeights, resize.index) + resize.currentSize }}
            />
          )}
        </div>
      </div>

      <div className="sheet-tabs">
        {workbook.sheets.map((s) => (
          <div
            key={s.id}
            className={s.id === workbook.activeSheetId ? 'sheet-tab active' : 'sheet-tab'}
            onClick={() => switchSheet(s.id)}
            onDoubleClick={() => renameSheet(s.id)}
          >
            <span>{s.name}</span>
            {workbook.sheets.length > 1 && (
              <button
                type="button"
                className="sheet-tab-close"
                onClick={(e) => {
                  e.stopPropagation()
                  deleteSheet(s.id)
                }}
                title="Delete sheet"
              >
                ×
              </button>
            )}
          </div>
        ))}
        <button type="button" className="sheet-tab-add" onClick={addSheet} title="Add sheet">
          +
        </button>
      </div>

      <StatusBar activeCellRef={activeKey} selectionCount={selectionCount} selectionSum={hasNumeric ? selectionSum : null} />

      {showChangelog && <ChangelogModal onClose={() => setShowChangelog(false)} />}
      {contextMenu && (
        <GridContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          onCut={cutSelection}
          onCopy={copySelection}
          onPaste={pasteSelection}
          onClear={clearSelection}
          onInsertRow={doInsertRow}
          onDeleteRow={doDeleteRow}
          onInsertColumn={doInsertColumn}
          onDeleteColumn={doDeleteColumn}
        />
      )}
    </div>
  )
}
