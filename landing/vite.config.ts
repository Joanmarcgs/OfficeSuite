import { defineConfig } from 'vite'

// https://vite.dev/config/
//
// Deliberately NOT a PWA (no VitePWA plugin here) — landing is just a
// 2-link launcher page to the real apps (Documents, Sheets), which are
// where offline/installable capability actually matters. Making landing
// itself installable registers a service worker whose scope ('/OfficeSuite/')
// is a strict ancestor of both apps' own paths — Workbox's default
// NavigationRoute fallback then intercepts navigation INTO Documents/Sheets
// and re-serves landing's own cached index.html instead, silently breaking
// both apps (this happened, and cost real time to track down: it reproduced
// identically in every browser and even fresh incognito windows, since the
// service worker reinstalls fresh on every visit).
export default defineConfig({
  base: '/OfficeSuite/',
})
