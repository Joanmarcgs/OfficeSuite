// Recently opened files, shown on the start screen. The FileSystemFileHandle
// itself is stored (IndexedDB can hold handles), so a recent file can be
// reopened later — in another window — without showing the picker again.

export interface RecentFile {
  id: string
  name: string
  handle: FileSystemFileHandle
  openedAt: number
  /** Pinned files stay at the top of the list and never fall off its end. */
  pinned?: boolean
}

const DB = 'officesuite-documents-recent'
const STORE = 'recent'
const MAX_RECENT = 15

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function withStore<R>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> {
  const db = await openDb()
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

export async function listRecent(): Promise<RecentFile[]> {
  const all = await withStore<RecentFile[]>('readonly', (s) => s.getAll())
  return all.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.openedAt - a.openedAt)
}

export function getRecent(id: string): Promise<RecentFile | undefined> {
  return withStore<RecentFile | undefined>('readonly', (s) => s.get(id))
}

export async function removeRecent(id: string): Promise<void> {
  await withStore('readwrite', (s) => s.delete(id))
}

/** Add (or bump) a file; returns its id. The same file on disk keeps one entry. */
export async function addRecent(handle: FileSystemFileHandle): Promise<string> {
  const existing = await listRecent()
  let id: string = crypto.randomUUID()
  let pinned: boolean | undefined
  for (const entry of existing) {
    if (await entry.handle.isSameEntry(handle).catch(() => false)) {
      id = entry.id
      pinned = entry.pinned
      break
    }
  }
  await withStore('readwrite', (s) => s.put({ id, name: handle.name, handle, openedAt: Date.now(), pinned } satisfies RecentFile))
  const stale = (await listRecent()).filter((e) => !e.pinned).slice(MAX_RECENT)
  for (const entry of stale) await removeRecent(entry.id)
  return id
}

export async function setPinned(id: string, pinned: boolean): Promise<void> {
  const entry = await getRecent(id)
  if (entry) await withStore('readwrite', (s) => s.put({ ...entry, pinned }))
}