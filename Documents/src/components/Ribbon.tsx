import { useEffect, useRef, useState } from 'react'
import './Ribbon.css'

export type RibbonTabId = 'home' | 'insert' | 'layout' | 'references' | 'review' | 'view' | 'help' | 'pdf'

export const RIBBON_TABS: { id: RibbonTabId; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'insert', label: 'Insert' },
  { id: 'layout', label: 'Layout' },
  { id: 'references', label: 'References' },
  { id: 'review', label: 'Review' },
  { id: 'view', label: 'View' },
  { id: 'help', label: 'Help' },
]

// Only shown while a PDF is open — a separate list rather than filtering
// RIBBON_TABS by mode inline, so the "PDF Tools" tab's position (right
// after Help, not interleaved with the docx tabs) is explicit here rather
// than implied by array order at the call site.
const PDF_TAB: { id: RibbonTabId; label: string } = { id: 'pdf', label: 'PDF Tools' }

interface RibbonProps {
  fileName: string
  status: string
  busy: boolean
  activeTab: RibbonTabId
  mode: 'docx' | 'pdf'
  onTabChange: (tab: RibbonTabId) => void
  onNew: () => void
  onOpen: () => void
  onSave: () => void
  onSaveAs: () => void
  onSaveAsPdf: () => void
}

export default function Ribbon({
  fileName,
  status,
  busy,
  activeTab,
  mode,
  onTabChange,
  onNew,
  onOpen,
  onSave,
  onSaveAs,
  onSaveAsPdf,
}: RibbonProps) {
  const [fileMenuOpen, setFileMenuOpen] = useState(false)
  const fileMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!fileMenuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (!fileMenuRef.current?.contains(e.target as Node)) setFileMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [fileMenuOpen])

  const runAndClose = (action: () => void) => () => {
    action()
    setFileMenuOpen(false)
  }

  return (
    <header className="ribbon-header">
      <div className="file-menu" ref={fileMenuRef}>
        <button
          type="button"
          className={fileMenuOpen ? 'ribbon-tab file-tab active' : 'ribbon-tab file-tab'}
          onClick={() => setFileMenuOpen((v) => !v)}
        >
          File
        </button>
        {fileMenuOpen && (
          <div className="file-menu-popover">
            <button type="button" disabled={busy} onClick={runAndClose(onNew)}>
              New
            </button>
            <button type="button" disabled={busy} onClick={runAndClose(onOpen)}>
              Open…
            </button>
            <button type="button" disabled={busy || mode !== 'docx'} onClick={runAndClose(onSave)}>
              Save
            </button>
            <button type="button" disabled={busy || mode !== 'docx'} onClick={runAndClose(onSaveAs)}>
              Save As…
            </button>
            <button type="button" disabled={busy || mode !== 'docx'} onClick={runAndClose(onSaveAsPdf)}>
              Save as PDF…
            </button>
          </div>
        )}
      </div>
      <nav className="ribbon-tabs">
        {RIBBON_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={activeTab === tab.id ? 'ribbon-tab active' : 'ribbon-tab'}
            onClick={() => onTabChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
        {mode === 'pdf' && (
          <button
            type="button"
            className={activeTab === PDF_TAB.id ? 'ribbon-tab ribbon-tab-pdf active' : 'ribbon-tab ribbon-tab-pdf'}
            onClick={() => onTabChange(PDF_TAB.id)}
          >
            {PDF_TAB.label}
          </button>
        )}
      </nav>
      <div className="ribbon-right">
        <span className="doc-name">{fileName}</span>
        <span className="status">{status}</span>
      </div>
    </header>
  )
}
