import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react'
import { pickDocxOrPdfHandle } from '../lib/fileAccess'
import { addRecent, listRecent, removeRecent, setPinned, type RecentFile } from '../lib/recentFiles'
import { TEMPLATES } from '../lib/templates'
import { documentWindowUrl } from '../lib/windowRole'
import { APP_VERSION, APP_BUILD } from '../lib/version'
import './Home.css'

interface HomeProps {
  /** A file the OS asked us to open, kept here when the browser blocked opening its window. */
  blockedLaunch: { name: string; handle: FileSystemFileHandle } | null
  onClearBlockedLaunch: () => void
}

function formatWhen(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

const isDocumentName = (name: string) => /\.(docx|pdf)$/i.test(name)

// Start screen: the app's first window. Documents are never opened in it —
// each one gets a window of its own — so this window keeps a title that never
// changes and always has the recent files at hand.
export default function Home({ blockedLaunch, onClearBlockedLaunch }: HomeProps) {
  const [recent, setRecent] = useState<RecentFile[]>([])
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState('')
  const [dragging, setDragging] = useState(false)

  const refresh = useCallback(() => {
    listRecent().then(setRecent).catch(console.error)
  }, [])

  useEffect(() => {
    refresh()
    // Other windows add files while this one sits in the background.
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  const openWindow = (params: { recent?: string; new?: boolean; template?: string }) => {
    const w = window.open(documentWindowUrl(params), '_blank')
    if (!w) setMessage('The browser blocked the new window. Allow pop-ups for this app and try again.')
    return !!w
  }

  // Must run inside the click/drop: asking for write access (so autosave can
  // write back to the file) needs a user gesture, and the permission then
  // carries over to the new window.
  const openHandle = async (handle: FileSystemFileHandle) => {
    setMessage('')
    // PDFs are only ever read, so don't ask to edit them.
    const mode = /\.pdf$/i.test(handle.name) ? 'read' : 'readwrite'
    await handle.requestPermission({ mode }).catch(() => undefined)
    const id = await addRecent(handle)
    if (openWindow({ recent: id })) refresh()
  }

  const handleOpen = async () => {
    try {
      const handle = await pickDocxOrPdfHandle()
      if (handle) await openHandle(handle)
    } catch (err) {
      console.error(err)
      setMessage('Could not open that file.')
    }
  }

  const handleRecent = async (entry: RecentFile) => {
    try {
      await openHandle(entry.handle)
    } catch (err) {
      console.error(err)
      setMessage(`Could not open ${entry.name}.`)
    }
  }

  const handleDrop = async (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    // Handles must be requested synchronously — the items are gone after an await.
    const pending = [...e.dataTransfer.items]
      .filter((item) => item.kind === 'file')
      .map((item) => (item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.())
    try {
      let opened = 0
      for (const p of pending) {
        const handle = await p
        if (handle?.kind === 'file' && isDocumentName(handle.name)) {
          await openHandle(handle as FileSystemFileHandle)
          opened++
        }
      }
      if (!opened) setMessage('Drop a .docx or .pdf file to open it.')
    } catch (err) {
      console.error(err)
      setMessage('Could not open the dropped file.')
    }
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? recent.filter((r) => r.name.toLowerCase().includes(q)) : recent
  }, [recent, query])

  return (
    <div
      className={`home${dragging ? ' home-dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={handleDrop}
    >
      <div className="home-inner">
        <header className="home-header">
          <div>
            <h1>Docs</h1>
            <p className="home-sub">Open, edit and save .docx files. View and annotate PDFs.</p>
          </div>
          <a className="home-other-app" href="../Sheets/" target="_blank" rel="noopener">
            Open Sheets ↗
          </a>
        </header>

        {blockedLaunch && (
          <div className="home-launch">
            <span>
              Open <strong>{blockedLaunch.name}</strong>?
            </span>
            <button
              type="button"
              className="home-primary"
              onClick={() => {
                const { handle } = blockedLaunch
                onClearBlockedLaunch()
                void openHandle(handle)
              }}
            >
              Open
            </button>
            <button type="button" onClick={onClearBlockedLaunch}>
              Dismiss
            </button>
          </div>
        )}

        <div className="home-actions">
          <button type="button" className="home-primary" onClick={() => openWindow({ new: true })}>
            New document
          </button>
          <button type="button" onClick={handleOpen}>
            Open file…
          </button>
          <span className="home-drop-hint">or drop a file here</span>
        </div>

        {message && <p className="home-message">{message}</p>}

        <h2>Start from a template</h2>
        <div className="home-templates">
          {TEMPLATES.map((t) => (
            <button key={t.id} type="button" className="home-template" onClick={() => openWindow({ template: t.id })}>
              <span className="home-template-name">{t.name}</span>
              <span className="home-template-desc">{t.description}</span>
            </button>
          ))}
        </div>

        <div className="home-recent-header">
          <h2>Recent</h2>
          {recent.length > 4 && (
            <input
              type="search"
              className="home-search"
              placeholder="Search recent files"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
        </div>
        {recent.length === 0 ? (
          <p className="home-empty">Files you open or save will show up here.</p>
        ) : visible.length === 0 ? (
          <p className="home-empty">No recent file matches “{query}”.</p>
        ) : (
          <ul className="home-recent">
            {visible.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className={`home-recent-pin${entry.pinned ? ' is-pinned' : ''}`}
                  title={entry.pinned ? 'Unpin' : 'Pin to the top'}
                  aria-label={entry.pinned ? `Unpin ${entry.name}` : `Pin ${entry.name}`}
                  aria-pressed={!!entry.pinned}
                  onClick={() => setPinned(entry.id, !entry.pinned).then(refresh, console.error)}
                >
                  {entry.pinned ? '★' : '☆'}
                </button>
                <button type="button" className="home-recent-open" onClick={() => handleRecent(entry)}>
                  <span className="home-recent-name">{entry.name}</span>
                  <span className="home-recent-when">{formatWhen(entry.openedAt)}</span>
                </button>
                <button
                  type="button"
                  className="home-recent-remove"
                  title="Remove from this list"
                  aria-label={`Remove ${entry.name} from recent files`}
                  onClick={() => removeRecent(entry.id).then(refresh, console.error)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        <p className="home-version">
          OfficeSuite - Docs v{APP_VERSION} (build {APP_BUILD})
        </p>
      </div>
      {dragging && <div className="home-drop-overlay">Drop to open</div>}
    </div>
  )
}
