import { useRegisterSW } from 'virtual:pwa-register/react'
import './UpdatePrompt.css'

// An installed app can stay open for days, so the browser's own update check
// (on navigation) would rarely fire — poll for a new service worker hourly.
const CHECK_EVERY_MS = 60 * 60 * 1000

export default function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return
      setInterval(() => {
        if (!registration.installing && navigator.onLine) registration.update().catch(() => undefined)
      }, CHECK_EVERY_MS)
    },
  })

  if (!needRefresh) return null

  return (
    <div className="update-prompt" role="alertdialog" aria-label="Update available">
      <div className="update-prompt-text">
        <strong>A new version is available.</strong>
        <span>Update now? The app will reload. Your work is saved automatically.</span>
      </div>
      <div className="update-prompt-actions">
        <button type="button" className="update-prompt-primary" onClick={() => updateServiceWorker(true)}>
          Update
        </button>
        <button type="button" onClick={() => setNeedRefresh(false)}>
          Later
        </button>
      </div>
    </div>
  )
}
