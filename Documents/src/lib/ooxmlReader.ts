import JSZip from 'jszip'
import type { JSONContent } from '@tiptap/core'
import { DEFAULT_MARGINS, matchPageSize, type PageSettings } from './pageSettings'

export interface OoxmlReadResult {
  doc: JSONContent
  warnings: string[]
  pageSettings?: PageSettings
}

// --- small XML helpers -----------------------------------------------------
// docx XML uses qualified tag names (e.g. "w:p") without a default xmlns, so
// plain tagName matching (as mammoth's own reader does) is enough — no need
// for namespace-aware DOM APIs.

function children(el: Element, tag: string): Element[] {
  return Array.from(el.children).filter((c) => c.tagName === tag)
}

function firstChild(el: Element | null, tag: string): Element | null {
  if (!el) return null
  return children(el, tag)[0] ?? null
}

function readBooleanToggle(el: Element | null): boolean {
  if (!el) return false
  const val = el.getAttribute('w:val')
  return val !== 'false' && val !== '0'
}

async function parseXml(zip: JSZip, path: string): Promise<Document | null> {
  const file = zip.file(path)
  if (!file) return null
  const text = await file.async('text')
  return new DOMParser().parseFromString(text, 'application/xml')
}

// --- styles.xml: styleId -> resolved role ----------------------------------

type ParagraphRole =
  | { kind: 'heading'; level: number }
  | { kind: 'blockquote' }
  | { kind: 'normal' }

function resolveStyleRole(styleName: string | null): ParagraphRole {
  if (!styleName) return { kind: 'normal' }
  const heading = /^heading\s*([1-6])$/i.exec(styleName)
  if (heading) return { kind: 'heading', level: parseInt(heading[1], 10) }
  if (/^title$/i.test(styleName)) return { kind: 'heading', level: 1 }
  if (/^subtitle$/i.test(styleName)) return { kind: 'heading', level: 2 }
  if (/^(intense )?quote$/i.test(styleName)) return { kind: 'blockquote' }
  return { kind: 'normal' }
}

async function readParagraphStyleNames(zip: JSZip): Promise<Map<string, string>> {
  const stylesDoc = await parseXml(zip, 'word/styles.xml')
  const names = new Map<string, string>()
  if (!stylesDoc) return names
  for (const styleEl of Array.from(stylesDoc.getElementsByTagName('w:style'))) {
    if (styleEl.getAttribute('w:type') !== 'paragraph') continue
    const styleId = styleEl.getAttribute('w:styleId')
    const nameVal = firstChild(styleEl, 'w:name')?.getAttribute('w:val')
    if (styleId && nameVal) names.set(styleId, nameVal)
  }
  return names
}

// --- numbering.xml: numId -> abstractNumId -> ilvl -> isOrdered ------------

interface NumberingInfo {
  isListParagraph(numId: string, level: number): boolean
  isOrdered(numId: string, level: number): boolean
}

async function readNumbering(zip: JSZip): Promise<NumberingInfo> {
  const doc = await parseXml(zip, 'word/numbering.xml')
  const numIdToAbstract = new Map<string, string>()
  const abstractLevelOrdered = new Map<string, Map<number, boolean>>()

  if (doc) {
    for (const numEl of Array.from(doc.getElementsByTagName('w:num'))) {
      const numId = numEl.getAttribute('w:numId')
      const abstractId = firstChild(numEl, 'w:abstractNumId')?.getAttribute('w:val')
      if (numId && abstractId) numIdToAbstract.set(numId, abstractId)
    }
    for (const abstractEl of Array.from(doc.getElementsByTagName('w:abstractNum'))) {
      const abstractId = abstractEl.getAttribute('w:abstractNumId')
      if (!abstractId) continue
      const levels = new Map<number, boolean>()
      for (const lvlEl of Array.from(abstractEl.getElementsByTagName('w:lvl'))) {
        const ilvl = lvlEl.getAttribute('w:ilvl')
        const numFmt = firstChild(lvlEl, 'w:numFmt')?.getAttribute('w:val')
        if (ilvl !== null) levels.set(parseInt(ilvl, 10), numFmt !== 'bullet')
      }
      abstractLevelOrdered.set(abstractId, levels)
    }
  }

  return {
    isListParagraph(numId, level) {
      const abstractId = numIdToAbstract.get(numId)
      return !!abstractId && !!abstractLevelOrdered.get(abstractId)?.has(level)
    },
    isOrdered(numId, level) {
      const abstractId = numIdToAbstract.get(numId)
      return abstractLevelOrdered.get(abstractId ?? '')?.get(level) ?? true
    },
  }
}

// --- relationships: rId -> target path --------------------------------------

async function readRelationships(zip: JSZip): Promise<Map<string, string>> {
  const doc = await parseXml(zip, 'word/_rels/document.xml.rels')
  const rels = new Map<string, string>()
  if (!doc) return rels
  for (const relEl of Array.from(doc.getElementsByTagName('Relationship'))) {
    const id = relEl.getAttribute('Id')
    const target = relEl.getAttribute('Target')
    if (id && target) rels.set(id, target)
  }
  return rels
}

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
}

// --- run (character) formatting ---------------------------------------------

interface RunFormatting {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  superscript: boolean
  subscript: boolean
  highlight: string | null
  color: string | null
  fontFamily: string | null
  fontSizePt: number | null
}

function readRunFormatting(rPr: Element | null): RunFormatting {
  const underlineEl = firstChild(rPr, 'w:u')
  const underlineVal = underlineEl?.getAttribute('w:val') ?? null
  const vertAlign = firstChild(rPr, 'w:vertAlign')?.getAttribute('w:val') ?? null
  const highlightVal = firstChild(rPr, 'w:highlight')?.getAttribute('w:val') ?? null
  const colorVal = firstChild(rPr, 'w:color')?.getAttribute('w:val') ?? null
  const fontVal = firstChild(rPr, 'w:rFonts')?.getAttribute('w:ascii') ?? null
  const szVal = firstChild(rPr, 'w:sz')?.getAttribute('w:val') ?? null

  return {
    bold: readBooleanToggle(firstChild(rPr, 'w:b')),
    italic: readBooleanToggle(firstChild(rPr, 'w:i')),
    underline: !!underlineEl && underlineVal !== 'none' && underlineVal !== 'false' && underlineVal !== '0',
    strike: readBooleanToggle(firstChild(rPr, 'w:strike')),
    superscript: vertAlign === 'superscript',
    subscript: vertAlign === 'subscript',
    // Keep the original OOXML camelCase (e.g. "darkBlue"): CSS keyword matching
    // is case-insensitive so it still works as a background-color, and it's
    // also the exact string docx's HighlightColor enum expects on export.
    highlight: highlightVal && highlightVal !== 'none' ? highlightVal : null,
    color: colorVal && colorVal !== 'auto' ? `#${colorVal}` : null,
    fontFamily: fontVal,
    fontSizePt: szVal && /^[0-9]+$/.test(szVal) ? parseInt(szVal, 10) / 2 : null,
  }
}

function marksFor(fmt: RunFormatting): NonNullable<JSONContent['marks']> {
  const marks: NonNullable<JSONContent['marks']> = []
  if (fmt.bold) marks.push({ type: 'bold' })
  if (fmt.italic) marks.push({ type: 'italic' })
  if (fmt.underline) marks.push({ type: 'underline' })
  if (fmt.strike) marks.push({ type: 'strike' })
  if (fmt.superscript) marks.push({ type: 'superscript' })
  if (fmt.subscript) marks.push({ type: 'subscript' })
  if (fmt.highlight) marks.push({ type: 'highlight', attrs: { color: fmt.highlight } })

  const textStyleAttrs: Record<string, string> = {}
  if (fmt.color) textStyleAttrs.color = fmt.color
  if (fmt.fontFamily) textStyleAttrs.fontFamily = fmt.fontFamily
  if (fmt.fontSizePt) textStyleAttrs.fontSize = `${fmt.fontSizePt}pt`
  if (Object.keys(textStyleAttrs).length > 0) {
    marks.push({ type: 'textStyle', attrs: textStyleAttrs })
  }
  return marks
}

// --- image (w:drawing) -------------------------------------------------------

const EMU_PER_PX = 9525

async function readDrawingImage(
  drawingEl: Element,
  zip: JSZip,
  relationships: Map<string, string>,
  warnings: string[],
): Promise<JSONContent | null> {
  const blip = drawingEl.getElementsByTagName('a:blip')[0]
  const embedId = blip?.getAttribute('r:embed')
  if (!embedId) return null

  const target = relationships.get(embedId)
  if (!target) {
    warnings.push('Could not resolve an embedded image relationship; image skipped.')
    return null
  }

  // A relationship Target starting with "/" is package-root-absolute per the
  // OPC spec (observed in the wild: some producers emit "/media/image4.png",
  // which lives at the package root, not under word/) — everything else is
  // relative to the referencing part's own folder, which for
  // word/_rels/document.xml.rels is word/. Treating every target as
  // word-relative (as this used to, unconditionally) silently pointed at a
  // path that doesn't exist in the zip for the absolute case, so the image
  // file lookup below always missed and every image was skipped.
  const mediaPath = target.startsWith('/') ? target.slice(1) : `word/${target}`
  const ext = mediaPath.split('.').pop()?.toLowerCase() ?? ''
  const mime = EXT_TO_MIME[ext]
  if (!mime) {
    warnings.push(`An embedded image (.${ext}) uses a format that isn't supported and was skipped.`)
    return null
  }

  const file = zip.file(mediaPath)
  if (!file) {
    warnings.push('An embedded image file was missing from the document and was skipped.')
    return null
  }
  const base64 = await file.async('base64')

  const extent = drawingEl.getElementsByTagName('wp:extent')[0]
  const cx = extent?.getAttribute('cx')
  const cy = extent?.getAttribute('cy')
  const width = cx ? Math.round(parseInt(cx, 10) / EMU_PER_PX) : null
  const height = cy ? Math.round(parseInt(cy, 10) / EMU_PER_PX) : null

  return {
    type: 'image',
    attrs: { src: `data:${mime};base64,${base64}`, width, height },
  }
}

// --- paragraph -> blocks -----------------------------------------------------

interface ParagraphResult {
  blocks: JSONContent[]
  list: { numId: string; level: number; ordered: boolean } | null
}

async function convertParagraph(
  pEl: Element,
  ctx: {
    zip: JSZip
    styleNames: Map<string, string>
    numbering: NumberingInfo
    relationships: Map<string, string>
    warnings: string[]
  },
): Promise<ParagraphResult> {
  const pPr = firstChild(pEl, 'w:pPr')
  const styleId = firstChild(pPr, 'w:pStyle')?.getAttribute('w:val') ?? null
  const styleName = styleId ? (ctx.styleNames.get(styleId) ?? null) : null
  const role = resolveStyleRole(styleName)

  const jc = firstChild(pPr, 'w:jc')?.getAttribute('w:val') ?? null
  const textAlign = jc === 'both' ? 'justify' : jc === 'left' || jc === 'right' || jc === 'center' ? jc : null

  const numPr = firstChild(pPr, 'w:numPr')
  const numId = firstChild(numPr, 'w:numId')?.getAttribute('w:val') ?? null
  const ilvl = firstChild(numPr, 'w:ilvl')?.getAttribute('w:val') ?? '0'
  const level = parseInt(ilvl, 10)
  const list =
    numId && ctx.numbering.isListParagraph(numId, level)
      ? { numId, level, ordered: ctx.numbering.isOrdered(numId, level) }
      : null

  // Collect runs, tracking the hyperlink URL (if any) each run is wrapped in.
  const runEls: { el: Element; href: string | null }[] = []
  for (const child of Array.from(pEl.children)) {
    if (child.tagName === 'w:r') {
      runEls.push({ el: child, href: null })
    } else if (child.tagName === 'w:hyperlink') {
      const relId = child.getAttribute('r:id')
      const href = relId ? (ctx.relationships.get(relId) ?? null) : null
      for (const r of children(child, 'w:r')) runEls.push({ el: r, href })
    }
  }

  const blocks: JSONContent[] = []
  let textContent: JSONContent[] = []

  const flushParagraph = () => {
    if (textContent.length === 0 && blocks.length > 0) return
    const node: JSONContent =
      role.kind === 'heading'
        ? { type: 'heading', attrs: { level: role.level, textAlign }, content: textContent }
        : { type: 'paragraph', attrs: { textAlign }, content: textContent }
    blocks.push(role.kind === 'blockquote' ? { type: 'blockquote', content: [node] } : node)
    textContent = []
  }

  for (const { el: runEl, href } of runEls) {
    const rPr = firstChild(runEl, 'w:rPr')
    const fmt = readRunFormatting(rPr)
    const marks = marksFor(fmt)
    if (href) marks.push({ type: 'link', attrs: { href } })

    for (const node of Array.from(runEl.children)) {
      if (node.tagName === 'w:t') {
        const text = node.textContent ?? ''
        if (text) textContent.push({ type: 'text', text, marks: marks.length ? marks : undefined })
      } else if (node.tagName === 'w:tab') {
        textContent.push({ type: 'text', text: '\t', marks: marks.length ? marks : undefined })
      } else if (node.tagName === 'w:br') {
        if (node.getAttribute('w:type') === 'page') {
          // Only flush a paragraph if there's pending text — avoids a stray
          // empty paragraph before a page break alone on its own line.
          if (textContent.length > 0) flushParagraph()
          blocks.push({ type: 'pageBreak' })
        } else {
          textContent.push({ type: 'hardBreak' })
        }
      } else if (node.tagName === 'w:drawing') {
        // eslint-disable-next-line no-await-in-loop
        const image = await readDrawingImage(node, ctx.zip, ctx.relationships, ctx.warnings)
        if (image) {
          // Only flush a paragraph if there's pending text — avoids a stray
          // empty paragraph before an image that's alone on its own line.
          if (textContent.length > 0) flushParagraph()
          blocks.push(image)
        }
      }
    }
  }
  flushParagraph()

  return { blocks: blocks.length ? blocks : [{ type: 'paragraph', attrs: { textAlign }, content: [] }], list }
}

// --- table -------------------------------------------------------------------

async function convertTable(
  tblEl: Element,
  ctx: Parameters<typeof convertParagraph>[1],
): Promise<JSONContent> {
  const rows: JSONContent[] = []
  // Tracks, per grid column, the origin cell of an in-progress vertical merge
  // so continuation cells (w:vMerge without a restart) can be folded into its
  // rowspan instead of rendered as their own cell.
  const openMergeByColumn = new Map<number, JSONContent>()

  for (const trEl of children(tblEl, 'w:tr')) {
    const isHeader = !!firstChild(firstChild(trEl, 'w:trPr'), 'w:tblHeader')
    const cells: JSONContent[] = []
    let colIndex = 0

    for (const tcEl of children(trEl, 'w:tc')) {
      const tcPr = firstChild(tcEl, 'w:tcPr')
      const gridSpanVal = firstChild(tcPr, 'w:gridSpan')?.getAttribute('w:val')
      const gridSpan = gridSpanVal ? parseInt(gridSpanVal, 10) : 1
      const vMergeEl = firstChild(tcPr, 'w:vMerge')
      const isContinuation = !!vMergeEl && vMergeEl.getAttribute('w:val') !== 'restart'

      if (isContinuation) {
        const origin = openMergeByColumn.get(colIndex)
        if (origin) {
          const attrs = origin.attrs ?? {}
          origin.attrs = { ...attrs, rowspan: ((attrs.rowspan as number) ?? 1) + 1 }
        }
        colIndex += gridSpan
        continue
      }

      const cellParagraphs: JSONContent[] = []
      for (const pEl of children(tcEl, 'w:p')) {
        // eslint-disable-next-line no-await-in-loop
        const { blocks } = await convertParagraph(pEl, ctx)
        cellParagraphs.push(...blocks.filter((b) => b.type === 'paragraph' || b.type === 'heading'))
      }
      const cellNode: JSONContent = {
        type: isHeader ? 'tableHeader' : 'tableCell',
        attrs: gridSpan > 1 ? { colspan: gridSpan } : undefined,
        content: cellParagraphs.length ? cellParagraphs : [{ type: 'paragraph', content: [] }],
      }
      cells.push(cellNode)

      if (vMergeEl) {
        openMergeByColumn.set(colIndex, cellNode)
      } else {
        openMergeByColumn.delete(colIndex)
      }
      colIndex += gridSpan
    }
    rows.push({ type: 'tableRow', content: cells })
  }
  return { type: 'table', content: rows }
}

// --- list grouping -------------------------------------------------------------

interface ListFrame {
  ordered: boolean
  node: JSONContent
}

function createListWalker(topLevel: JSONContent[]) {
  const stack: ListFrame[] = []

  function attach(node: JSONContent) {
    if (stack.length === 0) {
      topLevel.push(node)
    } else {
      const top = stack[stack.length - 1]
      const items = top.node.content!
      items[items.length - 1].content!.push(node)
    }
  }

  function closeDownTo(depth: number) {
    while (stack.length > depth) {
      const finished = stack.pop()!
      attach(finished.node)
    }
  }

  return {
    pushListItem(level: number, ordered: boolean, itemContent: JSONContent[]) {
      closeDownTo(level + 1)
      if (stack.length === level + 1 && stack[stack.length - 1].ordered !== ordered) {
        closeDownTo(level)
      }
      while (stack.length <= level) {
        stack.push({ ordered, node: { type: ordered ? 'orderedList' : 'bulletList', content: [] } })
        // A paragraph can start a list directly at a deep level (e.g. ilvl=2)
        // with no shallower sibling ever seen — Word allows this (a
        // manually-demoted first item, or a list continuing from elsewhere).
        // Every frame below the target level needs *some* item to hold its
        // nested child list once it closes, so give intermediate frames an
        // empty synthetic item rather than leaving them with nothing to
        // attach into.
        if (stack.length - 1 < level) {
          stack[stack.length - 1].node.content!.push({
            type: 'listItem',
            content: [{ type: 'paragraph', content: [] }],
          })
        }
      }
      const top = stack[stack.length - 1]
      top.node.content!.push({ type: 'listItem', content: itemContent })
    },
    closeAll() {
      closeDownTo(0)
    },
  }
}

// --- sectPr: page size / orientation / margins ------------------------------

const TWIPS_PER_INCH = 1440

function readSectionProperties(documentXml: Document): PageSettings | undefined {
  const body = documentXml.getElementsByTagName('w:body')[0]
  const sectPr = body ? firstChild(body, 'w:sectPr') : null
  if (!sectPr) return undefined

  const pgSz = firstChild(sectPr, 'w:pgSz')
  const wTwips = pgSz?.getAttribute('w:w')
  const hTwips = pgSz?.getAttribute('w:h')
  if (!wTwips || !hTwips) return undefined

  const widthIn = parseInt(wTwips, 10) / TWIPS_PER_INCH
  const heightIn = parseInt(hTwips, 10) / TWIPS_PER_INCH
  const { pageSize, orientation: matchedOrientation } = matchPageSize(widthIn, heightIn)
  const orientation = pgSz?.getAttribute('w:orient') === 'landscape' ? 'landscape' : matchedOrientation

  const pgMar = firstChild(sectPr, 'w:pgMar')
  const marginIn = (attr: string, fallback: number) => {
    const val = pgMar?.getAttribute(attr)
    return val ? parseInt(val, 10) / TWIPS_PER_INCH : fallback
  }

  return {
    pageSize,
    orientation,
    margins: {
      top: marginIn('w:top', DEFAULT_MARGINS.top),
      right: marginIn('w:right', DEFAULT_MARGINS.right),
      bottom: marginIn('w:bottom', DEFAULT_MARGINS.bottom),
      left: marginIn('w:left', DEFAULT_MARGINS.left),
    },
  }
}

// --- entry point ---------------------------------------------------------------

export async function readDocx(data: ArrayBuffer): Promise<OoxmlReadResult> {
  const zip = await JSZip.loadAsync(data)
  const documentXml = await parseXml(zip, 'word/document.xml')
  if (!documentXml) {
    throw new Error('Could not find word/document.xml — this may not be a valid .docx file.')
  }

  const [styleNames, numbering, relationships] = await Promise.all([
    readParagraphStyleNames(zip),
    readNumbering(zip),
    readRelationships(zip),
  ])

  const warnings: string[] = []
  const ctx = { zip, styleNames, numbering, relationships, warnings }

  const body = documentXml.getElementsByTagName('w:body')[0]
  const topLevel: JSONContent[] = []
  const listWalker = createListWalker(topLevel)

  if (body) {
    for (const child of Array.from(body.children)) {
      if (child.tagName === 'w:p') {
        // eslint-disable-next-line no-await-in-loop
        const { blocks, list } = await convertParagraph(child, ctx)
        if (list) {
          listWalker.pushListItem(list.level, list.ordered, [blocks[0]])
          blocks.slice(1).forEach((b) => topLevel.push(b))
        } else {
          listWalker.closeAll()
          blocks.forEach((b) => topLevel.push(b))
        }
      } else if (child.tagName === 'w:tbl') {
        listWalker.closeAll()
        // eslint-disable-next-line no-await-in-loop
        topLevel.push(await convertTable(child, ctx))
      }
    }
  }
  listWalker.closeAll()

  if (topLevel.length === 0) topLevel.push({ type: 'paragraph', content: [] })

  return { doc: { type: 'doc', content: topLevel }, warnings, pageSettings: readSectionProperties(documentXml) }
}
