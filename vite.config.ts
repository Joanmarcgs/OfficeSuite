import { defineConfig } from 'vite'

// Config for `npm run preview:site` only (previewing the assembled site/ at
// the repo root — the umbrella landing page plus each app nested under its
// own path). Vite's default appType is 'spa', which enables an automatic
// HTML5-history fallback: any navigation request (Accept: text/html) that
// doesn't hit a literal file gets rewritten to serve this root's own
// index.html. That's exactly wrong here — site/Documents/ and site/Sheets/
// are real, separate apps with their own index.html, not SPA routes of the
// landing page. Without 'mpa', every navigation into either app silently
// re-served the landing page instead (relative links on it then compounded
// into paths like /Documents/Documents/Sheets on each further click).
export default defineConfig({
  appType: 'mpa',
})
