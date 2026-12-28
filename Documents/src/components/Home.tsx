import { useCallback, useEffect, useState } from 'react'
import { pickDocxOrPdfHandle } from '../lib/fileAccess'
import { addRecent, listRecent, removeRecent, type RecentFile } from '../lib/recentFiles'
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

// Start screen: the app's first window. Documents are never opened in it —
// each one gets a window of its own — so this window keeps the plain app name
// as its title and always has the recent files at hand.
export default function Home({ blockedLaunch, onClearBlockedLaunch }: HomeProps) {
  const [recent, setRecent] = useState<RecentFile[]>([])
  const [message, setMessage] = useState('')

  const refresh = useCallback(() => {
    listRecent().then(setRecent).catch(console.error)
  }, [])

  useEffect(() => {
    refresh()
    // Other windows add files while this one sits in the background.
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  const openWindow = (params: { recent?: string; new?: boolean }) => {
    const w = window.open(documentWindowUrl(params), '_blank')
    if (!w) setMessage('The browser blocked the new window. Allow pop-ups for this app and try again.')
    return !!w
  }

  // Must run inside the click: asking for write access (so autosave can write
  // back to the file) needs a user gesture, and the permission then carries
  // over to the new window.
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

  const handleRemove = async (entry: RecentFile) => {
    await removeRecent(entry.id)
    refresh()
  }

  return (
    <div className="home">
      <div className="home-inner">
        <h1>Docs</h1>
        <p className="home-sub">Open, edit and save .docx files. View and annotate PDFs.</p>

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
        </div>

        {message && <p className="home-message">{message}</p>}

        <h2>Recent</h2>
        {recent.length === 0 ? (
          <p className="home-empty">Files you open or save will show up here.</p>
        ) : (
          <ul className="home-recent">
            {recent.map((entry) => (
              <li key={entry.id}>
                <button type="button" className="home-recent-open" onClick={() => handleRecent(entry)}>
                  <span className="home-recent-name">{entry.name}</span>
                  <span className="home-recent-when">{formatWhen(entry.openedAt)}</span>
                </button>
                <button
                  type="button"
                  className="home-recent-remove"
                  title="Remove from this list"
                  aria-label={`Remove ${entry.name} from recent files`}
                  onClick={() => handleRemove(entry)}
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
    </div>
  )
}
