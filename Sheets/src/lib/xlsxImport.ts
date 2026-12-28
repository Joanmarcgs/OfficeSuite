import ExcelJS from 'exceljs'
import { cellKey } from './formulaEngine'
import {
  cumulativeSize,
  recalcSheet,
  type BorderStyle,
  type CellData,
  type CellStyle,
  type SheetData,
  type SheetImage,
  type WorkbookData,
} from './workbook'

const MIN_ROWS = 30
const MIN_COLS = 15
const BUFFER = 10
const DEFAULT_CELL_WIDTH = 90
const DEFAULT_ROW_HEIGHT = 24
const EMU_PER_PX = 9525 // 914400 EMU/inch ÷ 96 px/inch, the standard xlsx drawing unit

// This app runs entirely in the browser (exceljs, despite being Node-first,
// works client-side too) — no Node Buffer here, so base64-encode by hand
// via the browser's own btoa rather than pulling in a Buffer polyfill.
function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

// Excel column widths are in "characters" of the default font, not px —
// this is the same approximation SheetJS and friends use to convert.
function excelWidthToPx(width: number): number {
  return Math.round(width * 7 + 5)
}

// Excel row heights are in points.
function pointsToPx(points: number): number {
  return Math.round((points * 4) / 3)
}

function argbToHex(argb: string | undefined): string | undefined {
  if (!argb || argb.length < 6) return undefined
  return `#${argb.slice(-6).toLowerCase()}`
}

function numFmtToStyle(numFmt: string | undefined): CellStyle['numberFormat'] {
  if (!numFmt || numFmt === 'General') return undefined
  if (numFmt.includes('%')) return 'percent'
  if (numFmt.includes('$') || numFmt.includes('€') || numFmt.includes('£')) return 'currency'
  return 'number'
}

const BORDER_STYLE_MAP: Record<string, BorderStyle['style']> = {
  thin: 'thin',
  hair: 'thin',
  dotted: 'thin',
  dashDot: 'thin',
  dashDotDot: 'thin',
  medium: 'medium',
  mediumDashed: 'medium',
  mediumDashDot: 'medium',
  mediumDashDotDot: 'medium',
  slantDashDot: 'medium',
  thick: 'thick',
  double: 'thick',
}

function readBorderSide(side: Partial<ExcelJS.Border> | undefined): BorderStyle | undefined {
  if (!side || !side.style) return undefined
  const style = BORDER_STYLE_MAP[side.style] ?? 'thin'
  const color = argbToHex(side.color?.argb)
  return color ? { style, color } : { style }
}

function readCellStyle(cell: ExcelJS.Cell): CellStyle | undefined {
  const style: CellStyle = {}
  if (cell.font?.bold) style.bold = true
  if (cell.font?.italic) style.italic = true
  if (cell.font?.underline) style.underline = true
  if (cell.font?.strike) style.strike = true
  if (cell.font?.name) style.fontFamily = cell.font.name
  if (cell.font?.size) style.fontSize = cell.font.size

  const align = cell.alignment?.horizontal
  if (align === 'left' || align === 'center' || align === 'right') style.align = align
  const vAlign = cell.alignment?.vertical
  if (vAlign === 'top' || vAlign === 'middle' || vAlign === 'bottom') style.verticalAlign = vAlign
  if (cell.alignment?.wrapText) style.wrapText = true

  const numberFormat = numFmtToStyle(cell.numFmt)
  if (numberFormat) style.numberFormat = numberFormat

  const fgColor = cell.fill && cell.fill.type === 'pattern' ? cell.fill.fgColor?.argb : undefined
  const bg = argbToHex(fgColor)
  if (bg) style.bg = bg
  const fontColor = argbToHex(cell.font?.color?.argb)
  if (fontColor) style.color = fontColor

  const top = readBorderSide(cell.border?.top)
  if (top) style.borderTop = top
  const right = readBorderSide(cell.border?.right)
  if (right) style.borderRight = right
  const bottom = readBorderSide(cell.border?.bottom)
  if (bottom) style.borderBottom = bottom
  const left = readBorderSide(cell.border?.left)
  if (left) style.borderLeft = left

  return Object.keys(style).length > 0 ? style : undefined
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

// Dates round-trip through exceljs as real JS Date objects; there's no
// native date cell type in our own model, so they're stored as readable
// text (previously this used the full ISO string including a
// "T00:00:00.000Z" suffix on every date-only cell, which was correct but
// unreadable).
function formatDateCell(d: Date): string {
  const datePart = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
  const hasTime = d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds()
  if (!hasTime) return datePart
  return `${datePart} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

function cellRawAndValue(cell: ExcelJS.Cell): { raw: string; value: CellData['value'] } {
  const v = cell.value
  if (v && typeof v === 'object' && 'formula' in v) {
    const formulaValue = v as ExcelJS.CellFormulaValue
    const result = formulaValue.result
    const value = typeof result === 'object' ? null : ((result as CellData['value']) ?? null)
    return { raw: `=${formulaValue.formula}`, value }
  }
  if (v instanceof Date) {
    const text = formatDateCell(v)
    return { raw: text, value: text }
  }
  if (v && typeof v === 'object' && 'richText' in v) {
    const text = (v as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join('')
    return { raw: text, value: text }
  }
  if (v === null || v === undefined) return { raw: '', value: null }
  if (typeof v === 'number') return { raw: String(v), value: v }
  if (typeof v === 'boolean') return { raw: v ? 'TRUE' : 'FALSE', value: v }
  return { raw: String(v), value: String(v) }
}

const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif' }

function anchorToPx(colWidthsPx: number[], rowHeightsPx: number[], col: number, row: number, colOffEmu: number, rowOffEmu: number) {
  return {
    x: cumulativeSize(colWidthsPx, col) + colOffEmu / EMU_PER_PX,
    y: cumulativeSize(rowHeightsPx, row) + rowOffEmu / EMU_PER_PX,
  }
}

function readImages(
  workbook: ExcelJS.Workbook,
  worksheet: ExcelJS.Worksheet,
  colWidthsPx: number[],
  rowHeightsPx: number[],
): SheetImage[] {
  const images: SheetImage[] = []
  const media = workbook.model.media as { extension?: string; buffer?: ArrayBuffer | Uint8Array }[] | undefined
  for (const img of worksheet.getImages()) {
    const mediaItem = media?.[Number(img.imageId)]
    if (!mediaItem?.buffer) continue
    const mime = IMAGE_MIME[mediaItem.extension ?? 'png'] ?? 'image/png'
    const bytes = mediaItem.buffer instanceof Uint8Array ? mediaItem.buffer : new Uint8Array(mediaItem.buffer)
    const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`

    // A oneCellAnchor image's size can show up two different ways depending
    // on who wrote the file: real Excel/other tools tend to populate `br`
    // (a computed bottom-right cell+offset) alongside `tl`, while exceljs's
    // own writer (see xlsxExport.ts) only writes `ext` (a direct width/height
    // in px) and leaves `br` unset on read-back. Prefer `ext` when present —
    // it's already in px, no anchor math needed — and fall back to the
    // tl/br delta otherwise.
    const { tl, br, ext } = img.range as ExcelJS.ImageRange & { ext?: { width: number; height: number } }
    const tlPx = anchorToPx(colWidthsPx, rowHeightsPx, tl.nativeCol, tl.nativeRow, tl.nativeColOff, tl.nativeRowOff)
    let widthPx = 100
    let heightPx = 100
    if (ext) {
      widthPx = ext.width
      heightPx = ext.height
    } else if (br) {
      const brPx = anchorToPx(colWidthsPx, rowHeightsPx, br.nativeCol, br.nativeRow, br.nativeColOff, br.nativeRowOff)
      widthPx = Math.max(1, brPx.x - tlPx.x)
      heightPx = Math.max(1, brPx.y - tlPx.y)
    }

    images.push({
      id: `img-${images.length}`,
      dataUrl,
      anchorCol: tl.nativeCol,
      anchorRow: tl.nativeRow,
      offsetXPx: tl.nativeColOff / EMU_PER_PX,
      offsetYPx: tl.nativeRowOff / EMU_PER_PX,
      widthPx,
      heightPx,
    })
  }
  return images
}

export async function xlsxToWorkbook(data: ArrayBuffer): Promise<WorkbookData> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(data)

  const sheets: SheetData[] = []
  workbook.eachSheet((worksheet) => {
    const cells: Record<string, CellData> = {}
    let maxCol = 0
    let maxRow = 0

    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const { raw, value } = cellRawAndValue(cell)
        const style = readCellStyle(cell)
        if (raw === '' && !style) return
        const key = cellKey(colNumber - 1, rowNumber - 1)
        cells[key] = { raw, value, style }
        maxCol = Math.max(maxCol, colNumber)
        maxRow = Math.max(maxRow, rowNumber)
      })
    })

    // Deliberately NOT `worksheet.columns` — accessing it forces exceljs to
    // materialize a Column object for every column up to the sheet's
    // declared dimensions (often the full 16384). getColumn() one at a time,
    // only for columns that actually have data, is far cheaper.
    const colWidths: Record<number, number> = {}
    for (let i = 1; i <= maxCol; i++) {
      const width = worksheet.getColumn(i).width
      if (width) colWidths[i - 1] = excelWidthToPx(width)
    }

    const rowHeights: Record<number, number> = {}
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (row.height) rowHeights[rowNumber - 1] = pointsToPx(row.height)
    })

    // exceljs exposes merges as plain "A1:C3" range strings on the model —
    // exactly the shape our own SheetData.merges expects, no translation
    // needed beyond copying them over.
    const merges = worksheet.model?.merges ?? []

    const rowCount = Math.max(MIN_ROWS, maxRow + BUFFER)
    const colCount = Math.max(MIN_COLS, maxCol + BUFFER)
    const colWidthsPx = Array.from({ length: colCount }, (_, i) => colWidths[i] ?? DEFAULT_CELL_WIDTH)
    const rowHeightsPx = Array.from({ length: rowCount }, (_, i) => rowHeights[i] ?? DEFAULT_ROW_HEIGHT)
    const images = readImages(workbook, worksheet, colWidthsPx, rowHeightsPx)
    const showGridLines = worksheet.views?.[0]?.showGridLines

    const sheet: SheetData = {
      id: `sheet-${sheets.length}-${worksheet.name}`,
      name: worksheet.name,
      rowCount,
      colCount,
      cells,
      colWidths: Object.keys(colWidths).length > 0 ? colWidths : undefined,
      rowHeights: Object.keys(rowHeights).length > 0 ? rowHeights : undefined,
      merges: merges.length > 0 ? merges : undefined,
      images: images.length > 0 ? images : undefined,
      showGridLines: showGridLines === false ? false : undefined,
    }
    sheets.push(recalcSheet(sheet))
  })

  if (sheets.length === 0) {
    throw new Error('Workbook has no sheets')
  }

  return { sheets, activeSheetId: sheets[0].id }
}
