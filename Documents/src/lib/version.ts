// Version and build are deliberately separate: Version only moves for a
// real new feature or a major bug fix, so it stays a meaningful signal
// instead of churning on every small patch. Build increments on every
// single shipped change (including small fixes) and is what actually
// identifies exactly what's running — useful since the installed PWA's
// service worker can silently keep serving a stale bundle otherwise.
// See changelog.ts: every entry there carries a build number, and only the
// entry that introduces a new Version sets its `version` field.
export const APP_VERSION = '1.10'
export const APP_BUILD = 33
