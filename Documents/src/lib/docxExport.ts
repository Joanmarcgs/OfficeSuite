import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  ImageRun,
  ExternalHyperlink,
  PageBreak,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  AlignmentType,
  HighlightColor,
  VerticalMergeType,
  PageOrientation,
  type ParagraphChild,
} from 'docx'
import type { JSONContent } from '@tiptap/core'
import { pageDimensionsIn, type PageSettings } from './pageSettings'

const VALID_HIGHLIGHT_COLORS = new Set<string>(Object.values(HighlightColor))

const TEXT_ALIGN_TO_DOCX: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
}

const MAX_IMAGE_WIDTH_PX = 600
const DEFAULT_IMAGE_SIZE = { width: 300, height: 200 }

const MIME_TO_DOCX_TYPE: Record<string, 'png' | 'jpg' | 'gif' | 'bmp'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
}

function dataUrlToImageParts(dataUrl: string): { type: 'png' | 'jpg' | 'gif' | 'bmp'; bytes: Uint8Array } | null {
  const match = /^data:([^;]+);base64,(.*)$/s.exec(dataUrl)
  if (!match) return null
  const type = MIME_TO_DOCX_TYPE[match[1]]
  // Legacy formats (EMF/WMF from pasted Office graphics, SVG, etc.) aren't
  // supported by the docx writer — drop rather than produce a corrupt file.
  if (!type) return null
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { type, bytes }
}

function imageRunFromNode(node: JSONContent): ImageRun | null {
  const src = node.attrs?.src as string | undefined
  if (!src) return null
  const parts = dataUrlToImageParts(src)
  if (!parts) return null

  let width = (node.attrs?.width as number | null) ?? DEFAULT_IMAGE_SIZE.width
  let height = (node.attrs?.height as number | null) ?? DEFAULT_IMAGE_SIZE.height
  if (width > MAX_IMAGE_WIDTH_PX) {
    height = Math.round((height * MAX_IMAGE_WIDTH_PX) / width)
    width = MAX_IMAGE_WIDTH_PX
  }

  return new ImageRun({
    type: parts.type,
    data: parts.bytes,
    transformation: { width, height },
  })
}

const HEADING_LEVELS: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
  5: HeadingLevel.HEADING_5,
  6: HeadingLevel.HEADING_6,
}

const ORDERED_LIST_REF = 'officesuite-ordered-list'

function marksToRunOptions(marks: JSONContent['marks']) {
  const opts: {
    bold?: boolean
    italics?: boolean
    underline?: object
    strike?: boolean
    superScript?: boolean
    subScript?: boolean
    color?: string
    font?: string
    size?: number
    highlight?: (typeof HighlightColor)[keyof typeof HighlightColor]
  } = {}
  for (const mark of marks ?? []) {
    if (mark.type === 'bold') opts.bold = true
    if (mark.type === 'italic') opts.italics = true
    if (mark.type === 'underline') opts.underline = {}
    if (mark.type === 'strike') opts.strike = true
    if (mark.type === 'superscript') opts.superScript = true
    if (mark.type === 'subscript') opts.subScript = true
    if (mark.type === 'highlight') {
      const color = mark.attrs?.color as string | undefined
      if (color && VALID_HIGHLIGHT_COLORS.has(color)) {
        opts.highlight = color as (typeof HighlightColor)[keyof typeof HighlightColor]
      }
    }
    if (mark.type === 'textStyle') {
      const color = mark.attrs?.color as string | undefined
      const fontFamily = mark.attrs?.fontFamily as string | undefined
      const fontSize = mark.attrs?.fontSize as string | undefined
      if (color) opts.color = color.replace(/^#/, '')
      if (fontFamily) opts.font = fontFamily
      if (fontSize) {
        const pt = parseFloat(fontSize)
        if (Number.isFinite(pt)) opts.size = Math.round(pt * 2)
      }
    }
  }
  return opts
}

function inlineToRuns(content: JSONContent[] | undefined): ParagraphChild[] {
  const runs: ParagraphChild[] = []
  for (const node of content ?? []) {
    if (node.type === 'text') {
      const run = new TextRun({ text: node.text ?? '', ...marksToRunOptions(node.marks) })
      const href = node.marks?.find((m) => m.type === 'link')?.attrs?.href as string | undefined
      runs.push(href ? new ExternalHyperlink({ children: [run], link: href }) : run)
    } else if (node.type === 'hardBreak') {
      runs.push(new TextRun({ text: '', break: 1 }))
    } else if (node.type === 'image') {
      const image = imageRunFromNode(node)
      if (image) runs.push(image)
    }
  }
  return runs
}

function paragraphFromNode(
  node: JSONContent,
  opts: { bullet?: { level: number }; numbering?: { level: number } } = {},
): Paragraph {
  const heading = node.type === 'heading' ? HEADING_LEVELS[node.attrs?.level as number] : undefined
  const textAlign = node.attrs?.textAlign as string | undefined
  return new Paragraph({
    heading,
    alignment: textAlign ? TEXT_ALIGN_TO_DOCX[textAlign] : undefined,
    bullet: opts.bullet,
    numbering: opts.numbering ? { reference: ORDERED_LIST_REF, level: opts.numbering.level } : undefined,
    children: inlineToRuns(node.content),
  })
}

function listToParagraphs(
  node: JSONContent,
  ordered: boolean,
  level: number,
): Paragraph[] {
  const paragraphs: Paragraph[] = []
  for (const item of node.content ?? []) {
    // listItem -> usually [paragraph, ...nestedLists]
    for (const child of item.content ?? []) {
      if (child.type === 'paragraph') {
        paragraphs.push(
          paragraphFromNode(
            child,
            ordered ? { numbering: { level } } : { bullet: { level } },
          ),
        )
      } else if (child.type === 'bulletList') {
        paragraphs.push(...listToParagraphs(child, false, level + 1))
      } else if (child.type === 'orderedList') {
        paragraphs.push(...listToParagraphs(child, true, level + 1))
      }
    }
  }
  return paragraphs
}

function tableFromNode(node: JSONContent): Table {
  const rowNodes = node.content ?? []
  const totalCols =
    (rowNodes[0]?.content ?? []).reduce((sum, c) => sum + ((c.attrs?.colspan as number) ?? 1), 0) || 1
  // Tracks, per grid column, how many more rows a vertical merge should continue for.
  const openMerges = new Map<number, number>()

  const rows = rowNodes.map((rowNode) => {
    const cells: TableCell[] = []
    const rowCells = rowNode.content ?? []
    let cellIdx = 0
    let col = 0

    while (col < totalCols) {
      const remaining = openMerges.get(col)
      if (remaining && remaining > 0) {
        cells.push(
          new TableCell({
            children: [new Paragraph({})],
            verticalMerge: VerticalMergeType.CONTINUE,
            width: { size: 100 / totalCols, type: WidthType.PERCENTAGE },
          }),
        )
        openMerges.set(col, remaining - 1)
        col += 1
        continue
      }

      const cellNode = rowCells[cellIdx++]
      if (!cellNode) break
      const colspan = (cellNode.attrs?.colspan as number) ?? 1
      const rowspan = (cellNode.attrs?.rowspan as number) ?? 1
      const cellParagraphs = (cellNode.content ?? []).map((p) => paragraphFromNode(p))
      cells.push(
        new TableCell({
          children: cellParagraphs.length ? cellParagraphs : [new Paragraph({})],
          width: { size: (100 * colspan) / totalCols, type: WidthType.PERCENTAGE },
          columnSpan: colspan > 1 ? colspan : undefined,
          verticalMerge: rowspan > 1 ? VerticalMergeType.RESTART : undefined,
        }),
      )
      if (rowspan > 1) openMerges.set(col, rowspan - 1)
      col += colspan
    }
    return new TableRow({ children: cells })
  })
  return new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } })
}

function docNodeToElements(doc: JSONContent): (Paragraph | Table)[] {
  const elements: (Paragraph | Table)[] = []
  for (const node of doc.content ?? []) {
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        elements.push(paragraphFromNode(node))
        break
      case 'bulletList':
        elements.push(...listToParagraphs(node, false, 0))
        break
      case 'orderedList':
        elements.push(...listToParagraphs(node, true, 0))
        break
      case 'table':
        elements.push(tableFromNode(node))
        break
      case 'blockquote':
        for (const inner of node.content ?? []) {
          elements.push(paragraphFromNode(inner))
        }
        break
      case 'image': {
        const image = imageRunFromNode(node)
        if (image) elements.push(new Paragraph({ children: [image] }))
        break
      }
      case 'pageBreak':
        elements.push(new Paragraph({ children: [new PageBreak()] }))
        break
      default:
        break
    }
  }
  return elements
}

const TWIPS_PER_INCH = 1440
const inchesToTwips = (inches: number) => Math.round(inches * TWIPS_PER_INCH)

export async function editorJsonToDocxBlob(json: JSONContent, pageSettings?: PageSettings): Promise<Blob> {
  const { width, height } = pageSettings ? pageDimensionsIn(pageSettings) : { width: 8.27, height: 11.69 }
  const margins = pageSettings?.margins
  const document = new Document({
    numbering: {
      config: [
        {
          reference: ORDERED_LIST_REF,
          levels: [0, 1, 2].map((level) => ({
            level,
            format: 'decimal' as const,
            text: '%' + (level + 1) + '.',
            alignment: 'start' as const,
          })),
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: inchesToTwips(width),
              height: inchesToTwips(height),
              orientation: pageSettings?.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: margins
              ? {
                  top: inchesToTwips(margins.top),
                  right: inchesToTwips(margins.right),
                  bottom: inchesToTwips(margins.bottom),
                  left: inchesToTwips(margins.left),
                }
              : undefined,
          },
        },
        children: docNodeToElements(json),
      },
    ],
  })
  return Packer.toBlob(document)
}
