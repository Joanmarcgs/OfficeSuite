import { Node, mergeAttributes } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { paginationPluginKey } from './PaginationExtension'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    pageBreak: {
      setPageBreak: () => ReturnType
    }
  }
}

const SCROLL_MARGIN_PX = 80

// Generous but finite: this is a safety cap in case pagination is disabled
// or its plugin state is ever missing, not the expected wait — normally the
// dirty flag clears within a frame or two.
const MAX_SETTLE_FRAMES = 30

/**
 * Scrolls the cursor into view with a comfortable margin, instead of
 * ProseMirror's own tr.scrollIntoView() (the minimal amount needed to make
 * it technically visible, right at the viewport edge). Waits for
 * PaginationExtension's own rAF-scheduled recompute to actually finish
 * first (polling its plugin state's `dirty` flag — see PaginationExtension
 * .ts) rather than guessing a fixed number of frames: the widget spacer
 * that actually pushes this position down onto "page 2" is inserted by
 * that recompute, which runs asynchronously after this command's
 * transaction dispatches, and how long it takes genuinely varies (bigger
 * documents, or the extra recompute a formatting-marks toggle happens to
 * schedule, change the timing) — scrolling before it settles measures
 * against a layout that's about to change and can land in the wrong place
 * or not scroll at all.
 */
function scrollCursorIntoView(view: EditorView) {
  let frame = 0
  const step = () => {
    frame += 1
    const dirty = paginationPluginKey.getState(view.state)?.dirty
    if (dirty && frame < MAX_SETTLE_FRAMES) {
      requestAnimationFrame(step)
      return
    }
    const scroller = view.dom.closest<HTMLElement>('.editor-scroll')
    if (!scroller) return
    const coords = view.coordsAtPos(view.state.selection.from)
    const scrollerRect = scroller.getBoundingClientRect()
    if (coords.top < scrollerRect.top + SCROLL_MARGIN_PX) {
      scroller.scrollTop -= scrollerRect.top + SCROLL_MARGIN_PX - coords.top
    } else if (coords.bottom > scrollerRect.bottom - SCROLL_MARGIN_PX) {
      scroller.scrollTop += coords.bottom - (scrollerRect.bottom - SCROLL_MARGIN_PX)
    }
  }
  requestAnimationFrame(step)
}

/**
 * A real document node (not a decoration like the automatic page breaks) —
 * that's what makes a manual break persist through save/reload and survive
 * undo/redo like any other content. Renders invisibly by default; only
 * shows as a labeled bar when "show formatting marks" is on (see
 * .page-break-marker in Editor.css).
 */
export const PageBreakExtension = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,

  parseHTML() {
    return [{ tag: 'div[data-page-break]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-page-break': 'true', class: 'page-break-marker' })]
  },

  addCommands() {
    return {
      // Deliberately not commands.insertContent: it leaves where the cursor
      // lands up to ProseMirror's own Selection.near, which — when the break
      // ends up at the very end of a paragraph/document (the common case
      // for Ctrl+Enter) — finds no text position after it to land on and
      // falls back to a NodeSelection on the break itself (selectable:
      // true, above). That looked like "the cursor doesn't move" and then
      // typing replaced/deleted the selected break node instead of typing
      // on the new page. tr.replaceSelectionWith does the same correct
      // structural insertion (splitting the surrounding paragraph as
      // needed) but resolves to that same NodeSelection too, so it's
      // deliberately overridden below: NodeSelection.to (not .from — .from
      // is the position AT the node itself, which is what caused this exact
      // bug to come back once already) is the position right after it,
      // which is where a real text cursor belongs.
      setPageBreak:
        () =>
        ({ tr, dispatch, state, view }) => {
          if (dispatch) {
            const { pageBreak, paragraph } = state.schema.nodes
            tr.replaceSelectionWith(pageBreak.create())
            const afterPos = tr.selection.to
            if (tr.doc.resolve(afterPos).nodeAfter == null) {
              tr.insert(afterPos, paragraph.create())
            }
            tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos), 1))
            dispatch(tr)
            scrollCursorIntoView(view)
          }
          return true
        },
    }
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Enter': () => this.editor.commands.setPageBreak(),
    }
  },
})
