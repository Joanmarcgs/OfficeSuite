import { cellKey, colToLetters, parseCellKey } from './formulaEngine'
import { recalcSheet, type CellData, type SheetData } from './workbook'

// Row/column insert & delete shift existing cells' keys but do NOT rewrite
// formula text that references them — same documented limitation as the
// rest of v1's formula support (no automatic reference adjustment).
function remapCells(
  sheet: SheetData,
  remap: (pos: { col: number; row: number }) => { col: number; row: number } | null,
): Record<string, CellData> {
  const next: Record<string, CellData> = {}
  for (const [key, cell] of Object.entries(sheet.cells)) {
    const pos = parseCellKey(key)
    if (!pos) continue
    const newPos = remap(pos)
    if (!newPos) continue
    next[cellKey(newPos.col, newPos.row)] = cell
  }
  return next
}

export function insertRow(sheet: SheetData, atRow: number): SheetData {
  const cells = remapCells(sheet, (pos) => (pos.row >= atRow ? { ...pos, row: pos.row + 1 } : pos))
  return recalcSheet({ ...sheet, cells, rowCount: sheet.rowCount + 1 })
}

export function deleteRow(sheet: SheetData, atRow: number): SheetData {
  const cells = remapCells(sheet, (pos) => {
    if (pos.row === atRow) return null
    return pos.row > atRow ? { ...pos, row: pos.row - 1 } : pos
  })
  return recalcSheet({ ...sheet, cells, rowCount: Math.max(1, sheet.rowCount - 1) })
}

export function insertColumn(sheet: SheetData, atCol: number): SheetData {
  const cells = remapCells(sheet, (pos) => (pos.col >= atCol ? { ...pos, col: pos.col + 1 } : pos))
  return recalcSheet({ ...sheet, cells, colCount: sheet.colCount + 1 })
}

export function deleteColumn(sheet: SheetData, atCol: number): SheetData {
  const cells = remapCells(sheet, (pos) => {
    if (pos.col === atCol) return null
    return pos.col > atCol ? { ...pos, col: pos.col - 1 } : pos
  })
  return recalcSheet({ ...sheet, cells, colCount: Math.max(1, sheet.colCount - 1) })
}

export function nextSheetName(existingNames: string[]): string {
  let n = existingNames.length + 1
  while (existingNames.includes(`Sheet${n}`)) n++
  return `Sheet${n}`
}

export { colToLetters }
