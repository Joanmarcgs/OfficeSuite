import { useEffect, useRef } from 'react'
import './GridContextMenu.css'

interface GridContextMenuProps {
  x: number
  y: number
  onClose: () => void
  onCut: () => void
  onCopy: () => void
  onPaste: () => void
  onClear: () => void
  onInsertRow: () => void
  onDeleteRow: () => void
  onInsertColumn: () => void
  onDeleteColumn: () => void
}

export default function GridContextMenu({
  x,
  y,
  onClose,
  onCut,
  onCopy,
  onPaste,
  onClear,
  onInsertRow,
  onDeleteRow,
  onInsertColumn,
  onDeleteColumn,
}: GridContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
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
  const left = Math.min(x, window.innerWidth - 180)
  const top = Math.min(y, window.innerHeight - 280)

  const run = (fn: () => void) => () => {
    fn()
    onClose()
  }

  return (
    <div className="context-menu" ref={menuRef} style={{ left, top }}>
      <button type="button" onClick={run(onCut)}>
        Cut
      </button>
      <button type="button" onClick={run(onCopy)}>
        Copy
      </button>
      <button type="button" onClick={run(onPaste)}>
        Paste
      </button>
      <div className="context-menu-sep" />
      <button type="button" onClick={run(onClear)}>
        Clear contents
      </button>
      <div className="context-menu-sep" />
      <button type="button" onClick={run(onInsertRow)}>
        Insert row
      </button>
      <button type="button" onClick={run(onDeleteRow)}>
        Delete row
      </button>
      <button type="button" onClick={run(onInsertColumn)}>
        Insert column
      </button>
      <button type="button" onClick={run(onDeleteColumn)}>
        Delete column
      </button>
    </div>
  )
}
