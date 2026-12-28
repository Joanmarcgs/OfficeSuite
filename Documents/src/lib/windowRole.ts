// Tells a window whether it is the first window of the app, i.e. no other
// window of this app is open. Every window holds a shared Web Lock for as long
// as it lives (it is released automatically when the window closes or
// crashes), so "is anyone else holding it?" answers the question.
//
// The first window is always the start screen: Edge ignores later title
// changes of the window that cold-starts an installed app, so that window is
// better used for something whose title never changes ("Docs").

const LOCK = 'officesuite-documents-window'
let registered: Promise<boolean> | null = null

/** Registers this window; resolves true if it is the first one. Idempotent. */
export function registerWindow(): Promise<boolean> {
  registered ??= (async () => {
    if (!('locks' in navigator)) return true
    const snapshot = await navigator.locks.query()
    const othersOpen = (snapshot.held ?? []).some((l) => l.name === LOCK)
    void navigator.locks.request(LOCK, { mode: 'shared' }, () => new Promise<void>(() => undefined))
    return !othersOpen
  })()
  return registered
}

/** URL of a new document window of this app. */
export function documentWindowUrl(params: { recent?: string; new?: boolean; template?: string }): string {
  const url = new URL(location.pathname, location.origin)
  url.searchParams.set('w', crypto.randomUUID())
  if (params.recent) url.searchParams.set('recent', params.recent)
  if (params.new || params.template) url.searchParams.set('new', '1')
  if (params.template) url.searchParams.set('template', params.template)
  return url.toString()
}
