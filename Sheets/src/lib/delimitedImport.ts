import { cellKey } from './formulaEngine'
import { makeSheetId, recalcSheet, type CellData, type SheetData, type WorkbookData } from './workbook'

const MIN_ROWS = 30
const MIN_COLS = 15
const BUFFER = 10

export type DelimiterMode = 'raw' | 'comma' | 'tab' | 'semicolon' | 'custom'

export function delimiterModeToChar(mode: DelimiterMode, custom: string): string | null {
  switch (mode) {
    case 'raw':
      return null
    case 'comma':
      return ','
    case 'tab':
      return '\t'
    case 'semicolon':
      return ';'
    case 'custom':
      return custom.length > 0 ? custom[0] : null
  }
}

// Decodes a text file's bytes, sniffing a UTF-16LE/BE or UTF-8 BOM first.
// Windows tools (PowerShell's Export-Csv/Out-File in particular — this is
// exactly what Autopilot hardware-hash CSVs are, for example) commonly emit
// UTF-16LE; blindly decoding those as UTF-8 turns every other byte into the
// U+FFFD replacement glyph (the "?" in a diamond).
export function decodeDelimitedText(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(data.slice(2))
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(data.slice(2))
  }
  let text = new TextDecoder('utf-8').decode(data)
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1) // UTF-8 BOM
  return text
}

// RFC4180-ish delimited-text parser (comma for CSV, tab for TSV, or any
// other single-character delimiter): optional double-quoting (with "" as an
// escaped quote inside a quoted field), rows split on \n or \r\n. Good
// enough for the exports every common spreadsheet/tool produces; it isn't a
// full RFC4180 validator (e.g. it won't reject a stray quote in an
// unquoted field — it just includes it literally).
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let i = 0
  const n = text.length

  while (i < n) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i++
        continue
      }
      field += ch
      i++
      continue
    }
    if (ch === '"') {
      inQuotes = true
      i++
      continue
    }
    if (ch === delimiter) {
      row.push(field)
      field = ''
      i++
      continue
    }
    if (ch === '\r') {
      i++
      continue
    }
    if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      i++
      continue
    }
    field += ch
    i++
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function rowsToWorkbook(rows: string[][]): WorkbookData {
  const cells: Record<string, CellData> = {}
  let maxCol = 0

  for (let r = 0; r < rows.length; r++) {
    const cols = rows[r]
    maxCol = Math.max(maxCol, cols.length)
    for (let c = 0; c < cols.length; c++) {
      const raw = cols[c]
      if (raw === '') continue
      cells[cellKey(c, r)] = { raw, value: null }
    }
  }

  const sheet: SheetData = {
    id: makeSheetId(),
    name: 'Sheet1',
    rowCount: Math.max(MIN_ROWS, rows.length + BUFFER),
    colCount: Math.max(MIN_COLS, maxCol + BUFFER),
    cells,
  }
  const recalced = recalcSheet(sheet)
  return { sheets: [recalced], activeSheetId: recalced.id }
}

// "Raw" view: every physical line becomes a single cell in column A, with
// no delimiter splitting and no CSV-quote awareness — the literal contents
// of the file, one row per line. This is the default view for an opened
// .csv/.tsv, on the theory that showing the data exactly as it appears in
// the file is a safer starting point than guessing a delimiter/quoting
// convention wrong. The CSV Tools tab lets the user opt into splitting it.
export function rawLinesToWorkbook(text: string): WorkbookData {
  const lines = text.split(/\r\n|\r|\n/)
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return rowsToWorkbook(lines.map((line) => [line]))
}

export function delimitedTextToWorkbook(text: string, delimiter: string): WorkbookData {
  return rowsToWorkbook(parseDelimited(text, delimiter))
}
