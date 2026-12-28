import type { EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'

export interface PaginationGeometry {
  pageHeightPx: number
  marginTopPx: number
  marginBottomPx: number
  gapPx: number
  /** Current CSS `zoom` on the page stack, as a percentage (100 = no zoom).
   *  Needed to convert measure()'s getBoundingClientRect() reads (which
   *  scale with zoom) back to the logical px pageHeightPx/margins are
   *  always expressed in — see the comment on `measure` below. */
  zoomPercent: number
}

export interface PageBreak {
  /** ProseMirror document position immediately before the node that starts the new page. */
  pos: number
  /** Height of the spacer widget to insert at `pos`. */
  spacerPx: number
}

export interface TableSplit {
  /** Document position of the table node itself. */
  pos: number
  /** Row index of each row that starts a new visual sub-page (row 0 starting
   *  the table's first sub-page is implicit and not included). Purely
   *  geometry — the real <table> DOM is never altered by this; a
   *  presentation-only overlay uses it to draw a read-only split preview
   *  (see TableSplitExtension.ts) since a native <table> can't actually be
   *  laid out split across two boxes. */
  rowBreaks: number[]
  /** 0-based index of the page the table's first row lands on — every
   *  subsequent row-break advances one more page from here, so sub-page k
   *  (0-indexed) is page `startPageIndex + k`. */
  startPageIndex: number
}

export interface PaginationResult {
  breaks: PageBreak[]
  pageCount: number
  /**
   * Extra px height page `i` needs beyond the nominal `pageHeightPx`, e.g.
   * because it holds a table/image too tall to fit but not splittable
   * (see the "Known limitation" note below). Zero for every normal page.
   * The page backdrop must grow that page's sheet — and shift every
   * following page's top offset down — by this amount, or an oversized
   * block's tail visually spills past its page into the next one.
   */
  pageExtraHeights: number[]
  /** Row-level split geometry for every table too tall to fit on one page. */
  tableSplits: TableSplit[]
}

const SPACER_ATTR = 'paginationSpacer'
// Tables deliberately are NOT in this set: a spacer widget works between
// <li> siblings inside a <ul> (still ordinary block flow) but a native
// <table> lays its rows out with the CSS table algorithm, which doesn't
// leave room for an arbitrary block spacer between <tr> rows — inserting
// one there was tried and made things *worse* (foster-parented out of the
// table, breaking the row layout while the table still overflowed). Real
// table splitting needs the table to be rendered as two separate <table>
// elements, a materially bigger change than this decoration-based approach
// supports — not attempted here.
const SPLITTABLE_CONTAINER_TYPES = new Set(['bulletList', 'orderedList'])

/**
 * Walks the top-level nodes of the DOCUMENT (not the DOM) and decides where
 * page breaks fall, based on each node's actual rendered height — not an
 * estimate. Each break's spacer height fills the rest of the current page
 * (so every page occupies exactly `pageHeightPx` of flow, letting the page
 * backdrop sheets be positioned at simple fixed offsets) plus the
 * bottom/top margins and inter-page gap.
 *
 * Walking `doc.forEach` (not `view.dom.children`) matters: `doc.forEach`
 * gives the exact document position before each top-level node, which is
 * what a widget decoration needs to land as a sibling rather than inside
 * it. An earlier version used `view.posAtDOM(child, 0)` on the DOM element
 * instead — for an element, offset 0 in `posAtDOM` means "the position at
 * the start of its *content*", not "immediately before it as a sibling".
 * For a leaf-ish node like a paragraph those coincide closely enough to
 * look right; for a list, it planted the break INSIDE the `<ul>`, between
 * two `<li>`s ("text appears between pages"). `view.nodeDOM(pos)` is the
 * correct, decoration-independent way to get the DOM element for a given
 * document position, which is what makes it safe to now deliberately do
 * the same thing (break between list items) on purpose, correctly.
 *
 * Known limitation: a single block taller than one full page still keeps
 * its full height reserved in the real flow rather than being split
 * mid-block — lists are the one exception that's genuinely split in the
 * DOM (see visitContainer below); an image or a single long paragraph
 * across pages is a materially bigger effort, not attempted here. Tables
 * get a lighter-weight middle ground: `tableSplits` below computes where a
 * too-tall table's rows WOULD break across pages, for a read-only visual
 * overlay (TableSplitExtension.ts) to preview — the real <table> itself
 * still can't be laid out split across two boxes (tried inserting a
 * decoration between <tr> rows; a plain block spacer doesn't fit into CSS
 * table layout and just broke the row layout instead of splitting it), so
 * it stays one continuous editable block whenever it's actually being
 * edited.
 */
export function computePageBreaks(view: EditorView, geometry: PaginationGeometry): PaginationResult {
  const { pageHeightPx, marginTopPx, marginBottomPx, gapPx, zoomPercent } = geometry
  const availableHeight = Math.max(1, pageHeightPx - marginTopPx - marginBottomPx)
  const zoomFactor = zoomPercent / 100

  const breaks: PageBreak[] = []
  const pageExtraHeights: number[] = []
  const tableSplits: TableSplit[] = []
  let runningHeight = 0

  // getBoundingClientRect() (subpixel-precise) instead of offsetHeight
  // (rounds to a whole px) — this is what makes the fractional
  // availableHeight budget (e.g. 933.1733...px) actually add up exactly
  // over a long document instead of silently drifting by a few px every
  // few hundred paragraphs (confirmed: was visible as content creeping a
  // few px per page on a 27-page document, worst near manual page breaks).
  // getBoundingClientRect() DOES scale with an ancestor's CSS `zoom`
  // (unlike offsetHeight), so it has to be divided back down to the
  // logical px pageHeightPx/margins are always expressed in. An earlier
  // version tried this same division and broke at 150% zoom (a 3-page
  // document miscounted as 2) — geometryRef never carried zoomPercent back
  // then, and nothing forced a recompute when zoom changed either, so a
  // recompute done at one zoom level could still be dividing by a
  // *different*, stale zoom factor. Both are fixed now: zoomPercent is
  // part of the geometry, and Editor.tsx's zoomPercent effect forces a
  // fresh recompute whenever it changes — verified page count and layout
  // stay correct at 100%, 150%, and 200% zoom (see round notes).
  const measure = (pos: number): number => {
    const dom = view.nodeDOM(pos)
    return dom instanceof HTMLElement ? dom.getBoundingClientRect().height / zoomFactor : 0
  }

  const pushBreak = (pos: number) => {
    const fillRemaining = Math.max(0, availableHeight - runningHeight)
    breaks.push({ pos, spacerPx: fillRemaining + marginBottomPx + gapPx + marginTopPx })
    // The page that's ending here may have overrun availableHeight (an
    // unsplittable table/image too tall to fit) — record how much so the
    // backdrop can grow that page's sheet instead of letting the overflow
    // spill past it.
    pageExtraHeights.push(Math.max(0, runningHeight - availableHeight))
    runningHeight = 0
  }

  // A list or table that doesn't fit whole gets walked child-by-child
  // (list item, or table row) instead of being treated as one indivisible
  // block, so "first item/row at the bottom of page 1, rest on page 2" can
  // happen. This loop (not a single split-point search) also handles a
  // container spanning more than two pages.
  const visitContainer = (containerNode: PMNode, containerStart: number) => {
    let childPos = containerStart + 1 // +1 to enter the container's content
    containerNode.forEach((childNode) => {
      const h = measure(childPos)
      if (runningHeight > 0 && runningHeight + h > availableHeight) {
        pushBreak(childPos)
      }
      runningHeight += h
      childPos += childNode.nodeSize
    })
  }

  view.state.doc.forEach((node, offset) => {
    if (node.type.name === 'pageBreak') {
      // Manual break: always starts a new page right after it, regardless
      // of how much room is left — that's the point of Ctrl+Enter.
      runningHeight += measure(offset)
      pushBreak(offset + node.nodeSize)
      return
    }

    const height = measure(offset)
    const overflows = runningHeight > 0 && runningHeight + height > availableHeight
    // A container taller than a whole page needs splitting even when it
    // starts at the top of a fresh page (runningHeight === 0, so
    // `overflows` above is false by definition) — that's the "starts right
    // after a manual page break" case this originally missed.
    const tooTallAlone = height > availableHeight

    if ((overflows || tooTallAlone) && SPLITTABLE_CONTAINER_TYPES.has(node.type.name) && node.childCount > 1) {
      visitContainer(node, offset)
      return
    }

    // A table too tall for one page can't actually be split in the real DOM
    // (see the module comment) — a decoration between <tr> rows breaks the
    // table's own layout instead of splitting it. What CAN happen instead:
    // reserve the flow space as if it spanned N real pages (so the backdrop
    // draws N normal page-sheets, not one abnormally tall one) by walking
    // its rows the same way visitContainer does for a list, but WITHOUT
    // emitting a decoration at the internal row boundaries — only one real
    // spacer decoration goes in, positioned right after the whole table, big
    // enough to cover every transition the table's rows would have crossed.
    // The real <table> itself always renders as one continuous block; the
    // row-break positions computed here exist purely for a read-only visual
    // overlay (TableSplitExtension.ts) to preview the split against.
    if (overflows) pushBreak(offset)
    if (tooTallAlone && node.type.name === 'table' && node.childCount > 1) {
      const startPageIndex = pageExtraHeights.length
      const rowBreaks: number[] = []
      let rowRunningHeight = 0
      let summedRowHeights = 0
      let accumulatedSpacer = 0
      let rowPos = offset + 1
      node.forEach((rowNode, _rowOffset, rowIndex) => {
        const h = measure(rowPos)
        summedRowHeights += h
        if (rowRunningHeight > 0 && rowRunningHeight + h > availableHeight) {
          rowBreaks.push(rowIndex)
          accumulatedSpacer += Math.max(0, availableHeight - rowRunningHeight) + marginBottomPx + gapPx + marginTopPx
          pageExtraHeights.push(Math.max(0, rowRunningHeight - availableHeight))
          rowRunningHeight = 0
        }
        rowRunningHeight += h
        rowPos += rowNode.nodeSize
      })

      if (rowBreaks.length > 0) {
        tableSplits.push({ pos: offset, rowBreaks, startPageIndex })
        // Summing each row's own offsetHeight doesn't necessarily equal the
        // real table's offsetHeight — border-collapse merges each pair of
        // adjacent rows' shared border into one, so the row-by-row sum
        // drifts from the true total by a small amount that compounds with
        // every split table in the document. Folding that correction into
        // the final segment (rather than the flow spacer being wrong)
        // keeps the *total* space this table+spacer reserves exactly
        // matching its real rendered height — the row-break positions
        // themselves stay approximate, but they only drive a read-only
        // visual preview (see TableSplitExtension.ts), not the flow.
        rowRunningHeight += measure(offset) - summedRowHeights
        // Close the table's own final sub-page the same way pushBreak
        // would, folded into the one real decoration below rather than a
        // separate call, since nothing may land exactly at this position
        // otherwise (the table might be the last thing in the document).
        accumulatedSpacer += Math.max(0, availableHeight - rowRunningHeight) + marginBottomPx + gapPx + marginTopPx
        pageExtraHeights.push(Math.max(0, rowRunningHeight - availableHeight))
        breaks.push({ pos: offset + node.nodeSize, spacerPx: accumulatedSpacer })
        runningHeight = 0
        return
      }
    }

    runningHeight += height
  })

  // The loop only records a page's extra height when it ends via pushBreak
  // — the last page never triggers one, so its extra (if any) is still
  // sitting in runningHeight and needs adding here.
  pageExtraHeights.push(Math.max(0, runningHeight - availableHeight))

  // pageExtraHeights (not breaks.length+1) is the true page count: a split
  // table's internal row-boundaries each get their own pageExtraHeights
  // entry (so the backdrop draws a real page-sheet for every one of them)
  // without a matching breaks[] decoration (that's what would corrupt the
  // table's own row layout — see the module comment).
  return { breaks, pageCount: pageExtraHeights.length, pageExtraHeights, tableSplits }
}

export { SPACER_ATTR }
