import {
  cellKey,
  collectDependencies,
  evaluate,
  parseCellKey,
  parseFormula,
  type CellPos,
  type CellValue,
  FormulaError,
} from './formulaEngine'

export interface BorderStyle {
  style: 'thin' | 'medium' | 'thick'
  color?: string
}

export interface CellStyle {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  align?: 'left' | 'center' | 'right'
  verticalAlign?: 'top' | 'middle' | 'bottom'
  wrapText?: boolean
  numberFormat?: 'general' | 'number' | 'currency' | 'percent'
  fontFamily?: string
  fontSize?: number
  bg?: string
  color?: string
  borderTop?: BorderStyle
  borderRight?: BorderStyle
  borderBottom?: BorderStyle
  borderLeft?: BorderStyle
}

export interface CellData {
  raw: string
  value: CellValue
  error?: string
  style?: CellStyle
}

export interface SheetImage {
  id: string
  /** data: URL — small enough (typically a few KB, a logo/icon) to keep inline. */
  dataUrl: string
  /** 0-based column/row containing the image's top-left corner. */
  anchorCol: number
  anchorRow: number
  /** Offset from that cell's own top-left, in px. */
  offsetXPx: number
  offsetYPx: number
  /** Fixed display size in px — doesn't resize when columns/rows do, only
   *  re-positions (matches Excel's "move but don't size with cells"). */
  widthPx: number
  heightPx: number
}

export interface SheetData {
  id: string
  name: string
  rowCount: number
  colCount: number
  cells: Record<string, CellData>
  /** Column index (0-based) -> width in px. Unset columns use the default. */
  colWidths?: Record<number, number>
  /** Row index (0-based) -> height in px. Unset rows use the default. */
  rowHeights?: Record<number, number>
  /** Merged cell ranges, each as an "A1:C3"-style range string. */
  merges?: string[]
  images?: SheetImage[]
  /** Whether the sheet's own gridlines are shown. Undefined means true. */
  showGridLines?: boolean
}

export interface WorkbookData {
  sheets: SheetData[]
  activeSheetId: string
}

export const DEFAULT_ROW_COUNT = 100
export const DEFAULT_COL_COUNT = 26

let nextId = 1
export function makeSheetId(): string {
  return `sheet-${nextId++}`
}

export function makeBlankSheet(name: string): SheetData {
  return { id: makeSheetId(), name, rowCount: DEFAULT_ROW_COUNT, colCount: DEFAULT_COL_COUNT, cells: {} }
}

export function makeBlankWorkbook(): WorkbookData {
  const sheet = makeBlankSheet('Sheet1')
  return { sheets: [sheet], activeSheetId: sheet.id }
}

// Coerces a plain (non-formula) cell's raw text into its display value —
// numeric strings become numbers, TRUE/FALSE become booleans, everything
// else stays text. No date/currency input parsing in v1 — numberFormat only
// affects how a numeric value is *displayed*, not how typed text is read.
function plainValue(raw: string): CellValue {
  if (raw === '') return null
  if (raw === 'TRUE') return true
  if (raw === 'FALSE') return false
  const n = Number(raw)
  if (!Number.isNaN(n)) return n
  return raw
}

/**
 * Recomputes every cell's `value`/`error` in a sheet from its `raw` text.
 * Builds a dependency graph over formula cells, topologically sorts them
 * (Kahn's algorithm), and evaluates in that order so a formula always sees
 * its dependencies' already-fresh values. Cells caught in a cycle — directly
 * or transitively — get `#CIRCULAR!` instead of hanging.
 */
export function recalcSheet(sheet: SheetData): SheetData {
  const formulaKeys = new Set<string>()
  const deps = new Map<string, string[]>() // cell -> cells it reads
  const parsed = new Map<string, ReturnType<typeof parseFormula> | null>()
  const parseErrors = new Map<string, string>()

  for (const [key, cell] of Object.entries(sheet.cells)) {
    if (!cell.raw.startsWith('=')) continue
    formulaKeys.add(key)
    try {
      const node = parseFormula(cell.raw.slice(1))
      parsed.set(key, node)
      deps.set(
        key,
        collectDependencies(node).map((pos) => cellKey(pos.col, pos.row)),
      )
    } catch (err) {
      parsed.set(key, null)
      parseErrors.set(key, err instanceof FormulaError ? err.code : '#ERROR!')
      deps.set(key, [])
    }
  }

  // Kahn's algorithm restricted to the formula-cell subgraph (dependencies
  // on plain-value cells are leaves that don't need ordering).
  const inDegree = new Map<string, number>()
  const dependents = new Map<string, string[]>()
  for (const key of formulaKeys) inDegree.set(key, 0)
  for (const key of formulaKeys) {
    for (const dep of deps.get(key) ?? []) {
      if (!formulaKeys.has(dep)) continue
      inDegree.set(key, (inDegree.get(key) ?? 0) + 1)
      dependents.set(dep, [...(dependents.get(dep) ?? []), key])
    }
  }

  const queue: string[] = []
  for (const [key, deg] of inDegree) if (deg === 0) queue.push(key)
  const order: string[] = []
  while (queue.length > 0) {
    const key = queue.shift()!
    order.push(key)
    for (const dependent of dependents.get(key) ?? []) {
      const remaining = (inDegree.get(dependent) ?? 0) - 1
      inDegree.set(dependent, remaining)
      if (remaining === 0) queue.push(dependent)
    }
  }
  const circular = new Set<string>()
  for (const key of formulaKeys) if (!order.includes(key)) circular.add(key)

  const nextCells: Record<string, CellData> = {}
  for (const [key, cell] of Object.entries(sheet.cells)) {
    nextCells[key] = { ...cell }
  }

  const getValue = (pos: CellPos): CellValue => {
    const key = cellKey(pos.col, pos.row)
    const cell = nextCells[key]
    return cell ? cell.value : null
  }

  // Plain-value cells and cells with parse errors resolve immediately;
  // formula cells with no cycle resolve in dependency order.
  for (const [key, cell] of Object.entries(sheet.cells)) {
    if (!formulaKeys.has(key)) {
      nextCells[key] = { ...cell, value: plainValue(cell.raw), error: undefined }
    }
  }
  for (const key of order) {
    const cell = sheet.cells[key]
    if (parseErrors.has(key)) {
      nextCells[key] = { ...cell, value: null, error: parseErrors.get(key) }
      continue
    }
    const node = parsed.get(key)!
    try {
      const value = evaluate(node, { getValue })
      nextCells[key] = { ...cell, value, error: undefined }
    } catch (err) {
      nextCells[key] = { ...cell, value: null, error: err instanceof FormulaError ? err.code : '#ERROR!' }
    }
  }
  for (const key of circular) {
    const cell = sheet.cells[key]
    nextCells[key] = { ...cell, value: null, error: '#CIRCULAR!' }
  }

  return { ...sheet, cells: nextCells }
}

/** Sum of sizes[0..index-1] — the pixel offset where `index` starts. */
export function cumulativeSize(sizes: number[], index: number): number {
  let sum = 0
  const end = Math.min(index, sizes.length)
  for (let i = 0; i < end; i++) sum += sizes[i]
  return sum
}

/** Parses an "A1:C3"-style merge range into 0-indexed bounds. */
export function parseMergeRange(range: string): { startCol: number; startRow: number; endCol: number; endRow: number } | null {
  const [fromKey, toKey] = range.split(':')
  const from = parseCellKey(fromKey)
  const to = toKey ? parseCellKey(toKey) : from
  if (!from || !to) return null
  return {
    startCol: Math.min(from.col, to.col),
    startRow: Math.min(from.row, to.row),
    endCol: Math.max(from.col, to.col),
    endRow: Math.max(from.row, to.row),
  }
}

export function recalcWorkbook(workbook: WorkbookData): WorkbookData {
  return { ...workbook, sheets: workbook.sheets.map(recalcSheet) }
}

export function formatCellValue(cell: CellData | undefined): string {
  if (!cell) return ''
  if (cell.error) return cell.error
  const { value } = cell
  if (value === null) return ''
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (typeof value === 'number') {
    const format = cell.style?.numberFormat
    if (format === 'currency') return value.toLocaleString(undefined, { style: 'currency', currency: 'USD' })
    if (format === 'percent') return `${(value * 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`
    if (format === 'number') return value.toLocaleString(undefined, { maximumFractionDigits: 2 })
    return String(value)
  }
  return value
}

export { cellKey, parseCellKey }
