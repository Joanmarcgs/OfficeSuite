import ExcelJS from 'exceljs'
import { parseCellKey } from './formulaEngine'
import type { BorderStyle, CellStyle, SheetData, WorkbookData } from './workbook'

const DEFAULT_CELL_WIDTH = 90
const DEFAULT_ROW_HEIGHT = 24

const IMAGE_EXTENSION: Record<string, 'png' | 'jpeg' | 'gif'> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/gif': 'gif',
}

function hexToArgb(hex: string | undefined): string | undefined {
  if (!hex) return undefined
  return `FF${hex.replace('#', '').toUpperCase()}`
}

function styleToNumFmt(format: CellStyle['numberFormat']): string | undefined {
  switch (format) {
    case 'number':
      return '#,##0.00'
    case 'currency':
      return '"$"#,##0.00'
    case 'percent':
      return '0.00%'
    default:
      return undefined
  }
}

// Inverse of xlsxImport's excelWidthToPx/pointsToPx.
function pxToExcelWidth(px: number): number {
  return Math.max(1, (px - 5) / 7)
}
function pxToPoints(px: number): number {
  return Math.max(1, (px * 3) / 4)
}

function borderSideToExcel(side: BorderStyle | undefined): Partial<ExcelJS.Border> | undefined {
  if (!side) return undefined
  return { style: side.style, color: side.color ? { argb: hexToArgb(side.color)! } : undefined }
}

function writeImages(wb: ExcelJS.Workbook, worksheet: ExcelJS.Worksheet, sheet: SheetData): void {
  if (!sheet.images?.length) return
  const colWidthsPx = Array.from({ length: sheet.colCount }, (_, i) => sheet.colWidths?.[i] ?? DEFAULT_CELL_WIDTH)
  const rowHeightsPx = Array.from({ length: sheet.rowCount }, (_, i) => sheet.rowHeights?.[i] ?? DEFAULT_ROW_HEIGHT)

  for (const img of sheet.images) {
    const match = /^data:([^;]+);base64,(.*)$/s.exec(img.dataUrl)
    if (!match) continue
    const extension = IMAGE_EXTENSION[match[1]] ?? 'png'
    const imageId = wb.addImage({ base64: match[2], extension })

    // exceljs's tl.col/row are fractional (e.g. 1.5 = halfway into column 2)
    // — convert our pixel offset within the anchor cell into that fraction.
    const anchorColWidth = colWidthsPx[img.anchorCol] ?? DEFAULT_CELL_WIDTH
    const anchorRowHeight = rowHeightsPx[img.anchorRow] ?? DEFAULT_ROW_HEIGHT
    worksheet.addImage(imageId, {
      tl: { col: img.anchorCol + img.offsetXPx / anchorColWidth, row: img.anchorRow + img.offsetYPx / anchorRowHeight },
      ext: { width: img.widthPx, height: img.heightPx },
    } as unknown as ExcelJS.ImageRange)
  }
}

export async function workbookToXlsxBlob(workbook: WorkbookData): Promise<Blob> {
  const wb = new ExcelJS.Workbook()

  for (const sheet of workbook.sheets) {
    const worksheet = wb.addWorksheet(sheet.name, {
      views: sheet.showGridLines === false ? [{ showGridLines: false }] : undefined,
    })

    if (sheet.colWidths) {
      for (const [colStr, px] of Object.entries(sheet.colWidths)) {
        worksheet.getColumn(Number(colStr) + 1).width = pxToExcelWidth(px)
      }
    }
    if (sheet.rowHeights) {
      for (const [rowStr, px] of Object.entries(sheet.rowHeights)) {
        worksheet.getRow(Number(rowStr) + 1).height = pxToPoints(px)
      }
    }

    for (const [key, cellData] of Object.entries(sheet.cells)) {
      if (cellData.raw === '' && !cellData.style) continue
      const pos = parseCellKey(key)
      if (!pos) continue
      const cell = worksheet.getCell(pos.row + 1, pos.col + 1)

      if (cellData.raw.startsWith('=')) {
        cell.value = { formula: cellData.raw.slice(1), result: cellData.error ? undefined : (cellData.value as never) }
      } else if (typeof cellData.value === 'number' || typeof cellData.value === 'boolean') {
        cell.value = cellData.value
      } else if (cellData.raw !== '') {
        cell.value = cellData.raw
      }

      const style = cellData.style
      if (style) {
        if (style.bold || style.italic || style.underline || style.strike || style.color || style.fontFamily || style.fontSize) {
          cell.font = {
            bold: style.bold,
            italic: style.italic,
            underline: style.underline,
            strike: style.strike,
            name: style.fontFamily,
            size: style.fontSize,
            color: style.color ? { argb: hexToArgb(style.color) } : undefined,
          }
        }
        if (style.align || style.verticalAlign || style.wrapText) {
          cell.alignment = { horizontal: style.align, vertical: style.verticalAlign, wrapText: style.wrapText }
        }
        const numFmt = styleToNumFmt(style.numberFormat)
        if (numFmt) cell.numFmt = numFmt
        if (style.bg) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hexToArgb(style.bg) } }
        }
        const border = {
          top: borderSideToExcel(style.borderTop),
          right: borderSideToExcel(style.borderRight),
          bottom: borderSideToExcel(style.borderBottom),
          left: borderSideToExcel(style.borderLeft),
        }
        if (border.top || border.right || border.bottom || border.left) cell.border = border
      }
    }

    // Merges are applied after every cell's value/style is written — exceljs
    // rejects writing to a non-top-left cell of an already-merged range, and
    // our own cells map should only ever have data at a merge's top-left
    // anyway, but doing this last avoids depending on that being true.
    for (const range of sheet.merges ?? []) {
      try {
        worksheet.mergeCells(range)
      } catch {
        // A malformed or overlapping range shouldn't fail the whole export.
      }
    }

    writeImages(wb, worksheet, sheet)
  }

  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}
