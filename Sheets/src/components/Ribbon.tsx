import { useEffect, useRef, useState } from 'react'
import './Ribbon.css'

export type RibbonTabId = 'home' | 'insert' | 'view' | 'help' | 'csv'

export const RIBBON_TABS: { id: RibbonTabId; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'insert', label: 'Insert' },
  { id: 'view', label: 'View' },
  { id: 'help', label: 'Help' },
]

// Only shown while the current workbook came from a .csv/.tsv file — same
// pattern as the Documents app's "PDF Tools" tab, which only appears while
// a PDF is open.
const CSV_TAB: { id: RibbonTabId; label: string } = { id: 'csv', label: 'CSV Tools' }

interface RibbonProps {
  fileName: string
  status: string
  busy: boolean
  activeTab: RibbonTabId
  showCsvTab: boolean
  onTabChange: (tab: RibbonTabId) => void
  onNew: () => void
  onOpen: () => void
  onSave: () => void
  onSaveAs: () => void
}

export default function Ribbon({
  fileName,
  status,
  busy,
  activeTab,
  showCsvTab,
  onTabChange,
  onNew,
  onOpen,
  onSave,
  onSaveAs,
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
            <button type="button" disabled={busy} onClick={runAndClose(onSave)}>
              Save
            </button>
            <button type="button" disabled={busy} onClick={runAndClose(onSaveAs)}>
              Save As…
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
        {showCsvTab && (
          <button
            type="button"
            className={activeTab === CSV_TAB.id ? 'ribbon-tab ribbon-tab-csv active' : 'ribbon-tab ribbon-tab-csv'}
            onClick={() => onTabChange(CSV_TAB.id)}
          >
            {CSV_TAB.label}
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
