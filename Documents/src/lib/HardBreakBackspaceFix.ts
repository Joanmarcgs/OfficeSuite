import { Extension } from '@tiptap/core'

/**
 * Backspace deleting a hardBreak normally relies on the browser's native
 * contentEditable deletion (deleteContentBackward), which ProseMirror then
 * reconciles into a transaction by diffing the resulting DOM. That path is
 * fragile right next to our own ↵ formatting-mark widget (a
 * contenteditable="false" span sitting immediately before every hardBreak,
 * see FormattingMarksExtension) — under rapid/held backspace it can
 * silently fail to register the deletion for one keystroke while the
 * cursor still visually advances, leaving orphaned hardBreak nodes behind
 * that were "typed through" but never actually removed.
 *
 * Handling Backspace explicitly here sidesteps that entirely: when the
 * node immediately before the cursor is a hardBreak, delete it directly
 * through a transaction instead of falling through to native DOM-diffing,
 * so the deletion can't get lost regardless of what's rendered next to it.
 */
export const HardBreakBackspaceFix = Extension.create({
  name: 'hardBreakBackspaceFix',

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { state, dispatch } = this.editor.view
        const { selection } = state
        if (!selection.empty) return false

        const { $from } = selection
        const before = $from.nodeBefore
        if (!before || before.type.name !== 'hardBreak') return false

        const pos = $from.pos
        dispatch(state.tr.delete(pos - before.nodeSize, pos))
        return true
      },
    }
  },
})
