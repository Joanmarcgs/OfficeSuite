import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'

export const formattingMarksPluginKey = new PluginKey<DecorationSet>('formattingMarks')

const PARAGRAPH_END_TYPES = new Set(['paragraph', 'heading'])

// Two things can't be done with plain CSS:
//  - spaces: there's no selector for "a space character inside a text
//    node," so each one gets wrapped in a <span class="fm-space"> that CSS
//    draws a centered "·" over via an absolutely-positioned ::after (the
//    space itself keeps its normal width/behavior; the dot is just an
//    overlay).
//  - line breaks: <br> flatly does not support ::before/::after in any
//    browser (verified directly — confirmed working on <p> in the same
//    page, confirmed silently no-op on <br>), so ↵ needs an actual widget
//    decoration inserted right after each hardBreak node instead.
//
// ¶ was originally plain CSS (::after on <p>/<h1-6>), which technically
// works but has a subtle bug: ::after renders after ALL of a block's
// children — including the invisible <br class="ProseMirror-trailingBreak">
// the browser auto-inserts as the block's last child whenever it needs
// somewhere to put the caret on an otherwise-empty line (e.g. right after a
// hardBreak with nothing typed yet). That extra <br> pushes ¶ onto a third,
// phantom row that neither the cursor nor any real content ever occupies —
// confirmed by measuring: the caret sits on row 2 (right after the real
// hardBreak, before the trailing one), ::after's ¶ landed on row 3 (after
// both). Rendering ¶ as a widget decoration at the paragraph's real
// content-end position instead fixes that.
//
// The widget's `side` has to be chosen per-block, not fixed, because the
// two things it affects — which visual side the native caret renders on,
// and where the document model actually inserts newly typed text — can
// disagree, and the wrong choice silently corrupts content:
//  - side: 1 makes the caret render correctly (left of ¶, matching where
//    you're actually about to type) and is safe for the overwhelming
//    majority of paragraphs — confirmed character-by-character via
//    editor.getJSON() for both plain text and a fully empty paragraph.
//  - side: -1 makes the caret render on the confusing side (right of ¶),
//    but is the only safe choice when the paragraph's last real content is
//    a hardBreak with nothing typed after it yet: tested side: 1 there and
//    the browser's own DOM-mutation path (used for input right after an
//    atomic leaf node like hardBreak, distinct from the fast path used for
//    plain text) inserted the typed text BEFORE the hardBreak instead of
//    after it — reversing document order silently, invisible on screen.
// So: side is -1 only when the block ends in a bare hardBreak, side 1
// everywhere else.
function buildDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.isText && node.text) {
      const text = node.text
      for (let i = 0; i < text.length; i++) {
        if (text[i] === ' ') {
          const from = pos + i
          decorations.push(Decoration.inline(from, from + 1, { class: 'fm-space' }))
        }
      }
    } else if (node.type.name === 'hardBreak') {
      // pos is the boundary right before the hardBreak node itself. Without
      // an explicit side, a widget at this position defaults to side: 0,
      // which ProseMirror renders AFTER the <br> that starts at the same
      // pos — so the ↵ landed on the line the break jumps TO, not the line
      // it jumps FROM, looking like two line breaks instead of one. side:
      // -1 forces it before the <br> in DOM order, same fix already used
      // for the pagination break spacer.
      decorations.push(
        Decoration.widget(
          pos,
          () => {
            const el = document.createElement('span')
            el.className = 'fm-break'
            el.textContent = '↵'
            return el
          },
          { side: -1 },
        ),
      )
    } else if (PARAGRAPH_END_TYPES.has(node.type.name)) {
      const endPos = pos + node.nodeSize - 1
      const endsInBareHardBreak = node.lastChild?.type.name === 'hardBreak'
      decorations.push(
        Decoration.widget(
          endPos,
          () => {
            const el = document.createElement('span')
            el.className = 'fm-para-end'
            el.textContent = '¶'
            return el
          },
          { side: endsInBareHardBreak ? -1 : 1 },
        ),
      )
    }
  })
  return DecorationSet.create(doc, decorations)
}

/** Dispatches a no-op transaction to force a rebuild after the enabled ref flips (mirrors triggerPaginationRecompute's reasoning). */
export function triggerFormattingMarksRefresh(view: EditorView): void {
  view.dispatch(view.state.tr.setMeta(formattingMarksPluginKey, true))
}

export function createFormattingMarksExtension(enabledRef: { current: boolean }) {
  return Extension.create({
    name: 'formattingMarks',

    addProseMirrorPlugins() {
      return [
        new Plugin<DecorationSet>({
          key: formattingMarksPluginKey,
          state: {
            init: (_, state) => (enabledRef.current ? buildDecorations(state.doc) : DecorationSet.empty),
            apply(tr, old) {
              if (!enabledRef.current) return DecorationSet.empty
              if (!tr.docChanged && !tr.getMeta(formattingMarksPluginKey)) return old.map(tr.mapping, tr.doc)
              return buildDecorations(tr.doc)
            },
          },
          props: {
            decorations(state) {
              return formattingMarksPluginKey.getState(state)
            },
          },
        }),
      ]
    },
  })
}
