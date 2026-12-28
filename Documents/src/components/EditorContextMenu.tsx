import { useEffect, useRef } from 'react'
import type { Editor as TiptapEditor } from '@tiptap/react'
import './EditorContextMenu.css'

interface EditorContextMenuProps {
  editor: TiptapEditor
  x: number
  y: number
  onClose: () => void
}

export default function EditorContextMenu({ editor, x, y, onClose }: EditorContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    // Capture phase: closes on the next click anywhere outside the menu.
    // Deliberately NOT also listening for 'contextmenu' here to re-close on
    // a second right-click — the editor's own handler already repositions
    // this same menu for that case (see Editor.tsx), and since it fires
    // first (editor DOM is a descendant of document, so bubbling reaches
    // document last), a redundant close listener here would immediately
    // undo that reposition instead of leaving the moved menu open.
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  // Clamp so the menu never renders partially off-screen near the right/
  // bottom edge — a fixed guess at the menu's own footprint (it's a small,
  // consistently-sized list) is simpler than measuring after mount and
  // avoids a first-frame jump.
  const left = Math.min(x, window.innerWidth - 200)
  const top = Math.min(y, window.innerHeight - 300)

  const hasSelection = !editor.state.selection.empty

  const run = (fn: () => void) => () => {
    fn()
    onClose()
  }

  const cut = () => {
    editor.chain().focus().run()
    document.execCommand('cut')
  }
  const copy = () => {
    editor.chain().focus().run()
    document.execCommand('copy')
  }
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text) editor.chain().focus().insertContent(text).run()
    } catch {
      // Clipboard-read permission denied or unavailable — nothing sensible
      // to do but leave the document unchanged; there's no error surface
      // worth interrupting the user for over a paste that silently no-oped.
    }
  }

  return (
    <div className="context-menu" ref={menuRef} style={{ left, top }}>
      <button type="button" disabled={!hasSelection} onClick={run(cut)}>
        Cut
      </button>
      <button type="button" disabled={!hasSelection} onClick={run(copy)}>
        Copy
      </button>
      <button type="button" onClick={run(paste)}>
        Paste
      </button>
      <div className="context-menu-sep" />
      <button type="button" onClick={run(() => editor.chain().focus().toggleBold().run())}>
        Bold
      </button>
      <button type="button" onClick={run(() => editor.chain().focus().toggleItalic().run())}>
        Italic
      </button>
      <button type="button" onClick={run(() => editor.chain().focus().toggleUnderline().run())}>
        Underline
      </button>
      <div className="context-menu-sep" />
      <button type="button" onClick={run(() => editor.chain().focus().selectAll().run())}>
        Select All
      </button>
    </div>
  )
}
