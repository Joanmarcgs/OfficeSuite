import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFImage } from 'pdf-lib'
import type { JSONContent } from '@tiptap/core'
import { pageDimensionsIn, type PageSettings } from './pageSettings'

// PDF's native unit is points (1/72in); our on-screen model works in CSS px
// (96/in). fontSize marks are already stored in pt (e.g. "12pt"), so those
// need no conversion — only page/margin/image dimensions do.
const PT_PER_INCH = 72
const PX_PER_INCH = 96
const inToPt = (inches: number) => inches * PT_PER_INCH
const pxToPt = (px: number) => (px * PT_PER_INCH) / PX_PER_INCH

const DEFAULT_FONT_SIZE_PT = 12
const HEADING_SIZES_PT: Record<number, number> = { 1: 24, 2: 20, 3: 16, 4: 14, 5: 12, 6: 12 }
const LINE_HEIGHT_FACTOR = 1.3
const PARAGRAPH_GAP_PT = 6
const LIST_INDENT_PT = 18

const MIME_TO_EMBED: Record<string, 'png' | 'jpg'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
}

function dataUrlToImageParts(dataUrl: string): { type: 'png' | 'jpg'; bytes: Uint8Array } | null {
  const match = /^data:([^;]+);base64,(.*)$/s.exec(dataUrl)
  if (!match) return null
  const type = MIME_TO_EMBED[match[1]]
  if (!type) return null
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { type, bytes }
}

interface Fonts {
  regular: PDFFont
  bold: PDFFont
  italic: PDFFont
  boldItalic: PDFFont
}

interface RunStyle {
  text: string
  bold: boolean
  italic: boolean
  size: number
  color: { r: number; g: number; b: number } | null
}

function hexToRgb01(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex)
  if (!m) return null
  const n = parseInt(m[1], 16)
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 }
}

// Splits a paragraph's inline content into per-word style runs, so mixed
// formatting on one line (a bold word next to a plain word) still measures
// and draws correctly — pdf-lib has no rich-text/auto-wrap primitive, this
// is the layout engine that's genuinely new for this feature (docxExport.ts
// doesn't need one; OOXML flows automatically).
function inlineToWordRuns(content: JSONContent[] | undefined, defaultSize: number, bold: boolean): RunStyle[] {
  const words: RunStyle[] = []
  for (const node of content ?? []) {
    if (node.type === 'text' && node.text) {
      let isBold = bold
      let isItalic = false
      let size = defaultSize
      let color: RunStyle['color'] = null
      for (const mark of node.marks ?? []) {
        if (mark.type === 'bold') isBold = true
        if (mark.type === 'italic') isItalic = true
        if (mark.type === 'textStyle') {
          const fontSize = mark.attrs?.fontSize as string | undefined
          if (fontSize) {
            const pt = parseFloat(fontSize)
            if (Number.isFinite(pt)) size = pt
          }
          const hex = mark.attrs?.color as string | undefined
          if (hex) color = hexToRgb01(hex)
        }
      }
      const parts = node.text.split(/(\s+)/).filter((s) => s.length > 0)
      for (const part of parts) words.push({ text: part, bold: isBold, italic: isItalic, size, color })
    } else if (node.type === 'hardBreak') {
      words.push({ text: '\n', bold, italic: false, size: defaultSize, color: null })
    }
  }
  return words
}

function fontFor(fonts: Fonts, bold: boolean, italic: boolean): PDFFont {
  if (bold && italic) return fonts.boldItalic
  if (bold) return fonts.bold
  if (italic) return fonts.italic
  return fonts.regular
}

interface Layout {
  pdfDoc: PDFDocument
  fonts: Fonts
  page: PDFPage
  pageWidthPt: number
  pageHeightPt: number
  marginTopPt: number
  marginBottomPt: number
  marginLeftPt: number
  marginRightPt: number
  cursorY: number
}

function newPage(l: Layout): void {
  l.page = l.pdfDoc.addPage([l.pageWidthPt, l.pageHeightPt])
  l.cursorY = l.pageHeightPt - l.marginTopPt
}

function ensureSpace(l: Layout, neededPt: number): void {
  if (l.cursorY - neededPt < l.marginBottomPt) newPage(l)
}

// Greedy word-wrap across mixed-style runs, drawing each wrapped line as it
// completes. `indentPt` offsets every line (used for list nesting);
// `prefix` (bullet/number marker) is drawn once, in the space before the
// text's hanging-indent column — every line (not just the first) starts at
// the same x so wrapped continuation lines stay aligned with the text
// above them rather than under the prefix.
function drawWrappedRuns(
  l: Layout,
  words: RunStyle[],
  fonts: Fonts,
  contentWidth: number,
  align: 'left' | 'center' | 'right',
  indentPt: number,
  prefix: string,
): void {
  const lineHeightOf = (size: number) => size * LINE_HEIGHT_FACTOR
  let line: { text: string; font: PDFFont; size: number; color: RunStyle['color'] }[] = []
  let lineWidth = 0
  let lineMaxHeight = 0
  let firstLine = true

  const prefixWidth = prefix ? fonts.regular.widthOfTextAtSize(prefix, DEFAULT_FONT_SIZE_PT) : 0
  const hangIndent = indentPt + prefixWidth
  const availWidth = contentWidth - hangIndent

  const flush = () => {
    if (line.length === 0 && !firstLine) return
    const lineHeight = lineMaxHeight || lineHeightOf(DEFAULT_FONT_SIZE_PT)
    ensureSpace(l, lineHeight)
    let x = l.marginLeftPt + hangIndent
    if (align === 'center') x += Math.max(0, (availWidth - lineWidth) / 2)
    else if (align === 'right') x += Math.max(0, availWidth - lineWidth)
    if (firstLine && prefix) {
      l.page.drawText(prefix, {
        x: l.marginLeftPt + indentPt,
        y: l.cursorY - lineHeight * 0.8,
        size: DEFAULT_FONT_SIZE_PT,
        font: fonts.regular,
      })
    }
    for (const seg of line) {
      const color = seg.color ?? { r: 0, g: 0, b: 0 }
      l.page.drawText(seg.text, {
        x,
        y: l.cursorY - lineHeight * 0.8,
        size: seg.size,
        font: seg.font,
        color: rgb(color.r, color.g, color.b),
      })
      x += seg.font.widthOfTextAtSize(seg.text, seg.size)
    }
    l.cursorY -= lineHeight
    line = []
    lineWidth = 0
    lineMaxHeight = 0
    firstLine = false
  }

  for (const word of words) {
    if (word.text === '\n') {
      flush()
      continue
    }
    const font = fontFor(fonts, word.bold, word.italic)
    const w = font.widthOfTextAtSize(word.text, word.size)
    if (lineWidth + w > availWidth && line.length > 0) flush()
    line.push({ text: word.text, font, size: word.size, color: word.color })
    lineWidth += w
    lineMaxHeight = Math.max(lineMaxHeight, lineHeightOf(word.size))
  }
  flush()
  l.cursorY -= PARAGRAPH_GAP_PT
}

function drawParagraph(l: Layout, node: JSONContent, prefix = '', indentPt = 0): void {
  const isHeading = node.type === 'heading'
  const level = (node.attrs?.level as number) ?? 1
  const defaultSize = isHeading ? (HEADING_SIZES_PT[level] ?? DEFAULT_FONT_SIZE_PT) : DEFAULT_FONT_SIZE_PT
  const align = ((node.attrs?.textAlign as string) ?? 'left') as 'left' | 'center' | 'right' | 'justify'
  const resolvedAlign = align === 'justify' ? 'left' : align
  const words = inlineToWordRuns(node.content, defaultSize, isHeading)
  const contentWidth = l.pageWidthPt - l.marginLeftPt - l.marginRightPt
  if (words.length === 0) {
    ensureSpace(l, defaultSize * LINE_HEIGHT_FACTOR)
    l.cursorY -= defaultSize * LINE_HEIGHT_FACTOR + PARAGRAPH_GAP_PT
    return
  }
  drawWrappedRuns(l, words, l.fonts, contentWidth, resolvedAlign, indentPt, prefix)
}

function drawImage(l: Layout, node: JSONContent): void {
  const src = node.attrs?.src as string | undefined
  if (!src) return
  const parts = dataUrlToImageParts(src)
  if (!parts) return
  const widthPx = (node.attrs?.width as number | null) ?? 300
  const heightPx = (node.attrs?.height as number | null) ?? 200
  const contentWidth = l.pageWidthPt - l.marginLeftPt - l.marginRightPt
  let widthPt = pxToPt(widthPx)
  let heightPt = pxToPt(heightPx)
  if (widthPt > contentWidth) {
    heightPt = (heightPt * contentWidth) / widthPt
    widthPt = contentWidth
  }
  ensureSpace(l, heightPt)
  // embedPng/embedJpg are async but only used here — hoisted to the caller
  // via a promise queue would overcomplicate this; images are embedded
  // eagerly before layout in editorJsonToPdfBlob instead (see imageCache).
  const cached = imageCacheGet(src)
  if (!cached) return
  l.page.drawImage(cached, { x: l.marginLeftPt, y: l.cursorY - heightPt, width: widthPt, height: heightPt })
  l.cursorY -= heightPt + PARAGRAPH_GAP_PT
}

// Small module-level cache so drawImage (sync, called during the layout
// walk) can look up an already-embedded image by its data URI — embedding
// itself is async and done in a prepass, see embedAllImages().
const imageCache = new Map<string, PDFImage>()
function imageCacheGet(src: string): PDFImage | undefined {
  return imageCache.get(src)
}

async function embedAllImages(pdfDoc: PDFDocument, doc: JSONContent): Promise<void> {
  const sources = new Set<string>()
  const collect = (nodes: JSONContent[] | undefined): void => {
    for (const node of nodes ?? []) {
      if (node.type === 'image' && node.attrs?.src) sources.add(node.attrs.src as string)
      collect(node.content)
    }
  }
  collect(doc.content)
  for (const src of sources) {
    const parts = dataUrlToImageParts(src)
    if (!parts) continue
    const embedded = parts.type === 'png' ? await pdfDoc.embedPng(parts.bytes) : await pdfDoc.embedJpg(parts.bytes)
    imageCache.set(src, embedded)
  }
}

function walkList(l: Layout, node: JSONContent, ordered: boolean, level: number): void {
  let index = 1
  for (const item of node.content ?? []) {
    for (const child of item.content ?? []) {
      if (child.type === 'paragraph') {
        const prefix = ordered ? `${index}.  ` : '•  '
        drawParagraph(l, child, prefix, level * LIST_INDENT_PT)
        index += 1
      } else if (child.type === 'bulletList') {
        walkList(l, child, false, level + 1)
      } else if (child.type === 'orderedList') {
        walkList(l, child, true, level + 1)
      }
    }
  }
}

// Tables, sub/superscript baseline shifting, highlight boxes, custom font
// embedding, and justify alignment are not implemented — see the v1.0.4
// plan notes. A table node here is skipped entirely rather than producing
// garbled output.
export async function editorJsonToPdfBlob(json: JSONContent, pageSettings?: PageSettings): Promise<Blob> {
  const pdfDoc = await PDFDocument.create()
  const fonts: Fonts = {
    regular: await pdfDoc.embedFont(StandardFonts.Helvetica),
    bold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    italic: await pdfDoc.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique),
  }

  await embedAllImages(pdfDoc, json)

  const { width, height } = pageDimensionsIn(
    pageSettings ?? { pageSize: 'A4', orientation: 'portrait', margins: { top: 1, right: 1, bottom: 1, left: 1 } },
  )
  const margins = pageSettings?.margins ?? { top: 1, right: 1, bottom: 1, left: 1 }

  const l: Layout = {
    pdfDoc,
    fonts,
    page: pdfDoc.addPage([inToPt(width), inToPt(height)]),
    pageWidthPt: inToPt(width),
    pageHeightPt: inToPt(height),
    marginTopPt: inToPt(margins.top),
    marginBottomPt: inToPt(margins.bottom),
    marginLeftPt: inToPt(margins.left),
    marginRightPt: inToPt(margins.right),
    cursorY: inToPt(height) - inToPt(margins.top),
  }

  for (const node of json.content ?? []) {
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        drawParagraph(l, node)
        break
      case 'bulletList':
        walkList(l, node, false, 0)
        break
      case 'orderedList':
        walkList(l, node, true, 0)
        break
      case 'image':
        drawImage(l, node)
        break
      case 'pageBreak':
        newPage(l)
        break
      case 'blockquote':
        for (const inner of node.content ?? []) drawParagraph(l, inner)
        break
      default:
        // table and anything else: skip cleanly, documented limitation.
        break
    }
  }

  imageCache.clear()
  const bytes = await pdfDoc.save()
  return new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' })
}
