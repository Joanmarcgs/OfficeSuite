import { useCallback, useEffect, useMemo, useRef } from 'react'

export interface Draft<T> {
  /** Full file name including extension, or null for a never-saved document. */
  name: string | null
  /** The linked file, if any, so Save keeps targeting the same file after a restore. */
  handle: FileSystemFileHandle | null
  savedAt: number
  /** The linked file's lastModified as of our own last read/write of it. */
  fileModified?: number | null
  payload: T
}

const STORE = 'drafts'
const KEY = 'current'

function openDb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function run<R>(dbName: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> {
  const db = await openDb(dbName)
  try {
    return await new Promise<R>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

// Drafts are keyed so several windows of the same app (each editing its own
// document) don't overwrite one another; the key defaults to a single shared
// slot for apps that only ever have one window's worth of state.
export function createDraftStore<T>(appName: string) {
  const dbName = `officesuite-${appName}-drafts`
  return {
    save: (draft: Draft<T>, key = KEY) => run(dbName, 'readwrite', (s) => s.put(draft, key)).then(() => undefined),
    load: (key = KEY) => run<Draft<T> | undefined>(dbName, 'readonly', (s) => s.get(key)),
    clear: (key = KEY) => run(dbName, 'readwrite', (s) => s.delete(key)).then(() => undefined),
    /** Drop drafts untouched for `maxAgeMs` (windows that were closed for good). */
    async purgeOlderThan(maxAgeMs: number) {
      const db = await openDb(dbName)
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE, 'readwrite')
          const req = tx.objectStore(STORE).openCursor()
          req.onsuccess = () => {
            const cursor = req.result
            if (!cursor) return
            if (Date.now() - ((cursor.value as Draft<T>).savedAt ?? 0) > maxAgeMs) cursor.delete()
            cursor.continue()
          }
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
          tx.onabort = () => reject(tx.error)
        })
      } finally {
        db.close()
      }
    },
  }
}

// Browsers only allow asking for write access to a file during a user
// gesture, and a file opened via the picker or the OS only comes with read
// access. So the first click/keypress inside the app after a file is linked
// asks for it (one prompt; Chromium can remember the answer for installed
// apps), and `onGranted` lets the caller flush whatever was waiting.
export function useRequestWritePermission(
  getHandle: () => FileSystemFileHandle | null,
  onGranted: () => void,
) {
  const getHandleRef = useRef(getHandle)
  const onGrantedRef = useRef(onGranted)
  useEffect(() => {
    getHandleRef.current = getHandle
    onGrantedRef.current = onGranted
  })

  useEffect(() => {
    let pending = false
    let denied: FileSystemFileHandle | null = null
    const onGesture = async () => {
      const handle = getHandleRef.current()
      if (!handle || pending || denied === handle) return
      pending = true
      try {
        if ((await handle.queryPermission({ mode: 'readwrite' })) === 'granted') return
        if ((await handle.requestPermission({ mode: 'readwrite' })) === 'granted') onGrantedRef.current()
        else denied = handle
      } catch (err) {
        console.error(err)
      } finally {
        pending = false
      }
    }
    document.addEventListener('pointerdown', onGesture, true)
    document.addEventListener('keydown', onGesture, true)
    return () => {
      document.removeEventListener('pointerdown', onGesture, true)
      document.removeEventListener('keydown', onGesture, true)
    }
  }, [])
}

// Debounced, never-overlapping task runner. `schedule()` marks the document
// dirty and (re)starts the timer; if the task is still running when more
// changes arrive it runs once more right after, so the last edit is never
// skipped. `flush()` runs a pending task immediately (tab hidden / closing).
// `maxWaitMs` caps how long a continuous burst of edits can postpone the task,
// so typing without a pause still gets written periodically.
export function useAutosaveTask(task: () => Promise<void>, delayMs: number, maxWaitMs = Infinity) {
  const taskRef = useRef(task)
  const timer = useRef<number | undefined>(undefined)
  const dirty = useRef(false)
  const running = useRef(false)
  const firstDirtyAt = useRef(0)

  useEffect(() => {
    taskRef.current = task
  })

  const run = useCallback(async () => {
    if (running.current) return
    running.current = true
    try {
      while (dirty.current) {
        dirty.current = false
        try {
          await taskRef.current()
        } catch (err) {
          console.error(err)
        }
      }
    } finally {
      running.current = false
    }
  }, [])

  const schedule = useCallback(() => {
    const now = Date.now()
    if (!dirty.current) firstDirtyAt.current = now
    dirty.current = true
    window.clearTimeout(timer.current)
    const untilMaxWait = firstDirtyAt.current + maxWaitMs - now
    timer.current = window.setTimeout(run, Math.max(0, Math.min(delayMs, untilMaxWait)))
  }, [run, delayMs, maxWaitMs])

  const flush = useCallback(() => {
    window.clearTimeout(timer.current)
    if (dirty.current) void run()
  }, [run])

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current)
    dirty.current = false
  }, [])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return useMemo(() => ({ schedule, flush, cancel }), [schedule, flush, cancel])
}
