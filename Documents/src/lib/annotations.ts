import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

export interface BaseAnnotation {
  id: string
  pageIndex: number
  /** All geometry in PDF points, relative to the page's top-left corner
   *  (DOM-style, y grows downward) — not screen px. Keeps annotations
   *  resolution/zoom-independent; only flipped to pdf-lib's bottom-left-up
   *  convention once, at save time. */
  x: number
  y: number
  width: number
  height: number
}

export interface TextAnnotation extends BaseAnnotation {
  type: 'text'
  text: string
  fontSize: number
  color: string
  border: boolean
  borderColor: string
}

export interface ShapeAnnotation extends BaseAnnotation {
  type: 'rect' | 'ellipse'
  fill: boolean
  fillColor: string
  border: boolean
  borderColor: string
}

export type Annotation = TextAnnotation | ShapeAnnotation

function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex)
  if (!m) return { r: 0, g: 0, b: 0 }
  const n = parseInt(m[1], 16)
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 }
}

const BORDER_WIDTH_PT = 1.5

// Loads (not creates) the original PDF and draws on top of it, so the
// source bytes are only ever read, never mutated — the caller always saves
// the result to a new location via savePdfAs, which is what actually keeps
// the original file untouched.
export async function applyAnnotationsToPdf(originalData: ArrayBuffer, annotations: Annotation[]): Promise<Blob> {
  const pdfDoc = await PDFDocument.load(originalData)
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
  const pages = pdfDoc.getPages()

  for (const ann of annotations) {
    const page = pages[ann.pageIndex]
    if (!page) continue
    const pageHeight = page.getHeight()

    if (ann.type === 'text') {
      const { r, g, b } = hexToRgb01(ann.color)
      page.drawText(ann.text, {
        x: ann.x,
        y: pageHeight - ann.y - ann.fontSize,
        size: ann.fontSize,
        font,
        color: rgb(r, g, b),
        maxWidth: ann.width,
        lineHeight: ann.fontSize * 1.2,
      })
      if (ann.border) {
        const bc = hexToRgb01(ann.borderColor)
        page.drawRectangle({
          x: ann.x,
          y: pageHeight - ann.y - ann.height,
          width: ann.width,
          height: ann.height,
          borderColor: rgb(bc.r, bc.g, bc.b),
          borderWidth: BORDER_WIDTH_PT,
        })
      }
      continue
    }

    const fillColor = ann.fill ? hexToRgb01(ann.fillColor) : null
    const borderColorRgb = ann.border ? hexToRgb01(ann.borderColor) : null

    if (ann.type === 'rect') {
      page.drawRectangle({
        x: ann.x,
        y: pageHeight - ann.y - ann.height,
        width: ann.width,
        height: ann.height,
        color: fillColor ? rgb(fillColor.r, fillColor.g, fillColor.b) : undefined,
        borderColor: borderColorRgb ? rgb(borderColorRgb.r, borderColorRgb.g, borderColorRgb.b) : undefined,
        borderWidth: borderColorRgb ? BORDER_WIDTH_PT : undefined,
      })
    } else {
      page.drawEllipse({
        x: ann.x + ann.width / 2,
        y: pageHeight - ann.y - ann.height / 2,
        xScale: ann.width / 2,
        yScale: ann.height / 2,
        color: fillColor ? rgb(fillColor.r, fillColor.g, fillColor.b) : undefined,
        borderColor: borderColorRgb ? rgb(borderColorRgb.r, borderColorRgb.g, borderColorRgb.b) : undefined,
        borderWidth: borderColorRgb ? BORDER_WIDTH_PT : undefined,
      })
    }
  }

  const bytes = await pdfDoc.save()
  return new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' })
}
