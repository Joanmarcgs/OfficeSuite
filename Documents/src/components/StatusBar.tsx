import { useEffect, useRef, useState } from 'react'
import type { Editor as TiptapEditor } from '@tiptap/react'
import { franc } from 'franc-min'
import { languageDisplayName } from '../lib/languageNames'
import './StatusBar.css'

interface StatusBarProps {
  editor: TiptapEditor
  pageCount: number
  pagesMode: boolean
  onTogglePagesMode: () => void
  currentPage: number
  zoomPercent: number
  onZoomChange: (percent: number) => void
}

const ZOOM_MIN = 50
const ZOOM_MAX = 200
const ZOOM_STEP = 10

function StatusBar({
  editor,
  pageCount,
  pagesMode,
  onTogglePagesMode,
  currentPage,
  zoomPercent,
  onZoomChange,
}: StatusBarProps) {
  const [language, setLanguage] = useState('—')
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const detect = () => {
      const text = editor.getText()
      setLanguage(text.trim().length < 10 ? '—' : languageDisplayName(franc(text)))
    }
    detect()
    const onUpdate = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      debounceRef.current = setTimeout(detect, 500)
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [editor])

  const wordCount = editor.storage.characterCount?.words() ?? 0

  const clampZoom = (v: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v))

  return (
    <div className="status-bar">
      <div className="status-bar-left">
        <span className="status-bar-item">
          {pagesMode ? `Page ${currentPage} of ${pageCount}` : '1 page'}
        </span>
        <span className="status-bar-sep" />
        <span className="status-bar-item">{wordCount} {wordCount === 1 ? 'word' : 'words'}</span>
        <span className="status-bar-sep" />
        <span className="status-bar-item">{language}</span>
      </div>
      <div className="status-bar-right">
        <button
          type="button"
          className="toolbar-btn"
          onClick={onTogglePagesMode}
          title="Toggle between paginated and single continuous sheet view"
        >
          {pagesMode ? '▤ Pages' : '▭ Continuous'}
        </button>
        <span className="status-bar-sep" />
        <input
          type="range"
          className="status-bar-zoom-slider"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={ZOOM_STEP}
          value={zoomPercent}
          onChange={(e) => onZoomChange(clampZoom(Number(e.target.value)))}
          title="Zoom"
        />
        <input
          type="number"
          className="status-bar-zoom-input"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={ZOOM_STEP}
          value={zoomPercent}
          onChange={(e) => onZoomChange(clampZoom(Number(e.target.value) || 100))}
        />
        <span className="status-bar-item">%</span>
      </div>
    </div>
  )
}

export default StatusBar
