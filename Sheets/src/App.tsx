import { useCallback, useEffect, useRef, useState } from 'react'
import Ribbon, { type RibbonTabId } from './components/Ribbon'
import Grid from './components/Grid'
import UpdatePrompt from './components/UpdatePrompt'
import Home from './components/Home'
import { xlsxToWorkbook } from './lib/xlsxImport'
import { workbookToXlsxBlob } from './lib/xlsxExport'
import {
  decodeDelimitedText,
  delimitedTextToWorkbook,
  delimiterModeToChar,
  rawLinesToWorkbook,
  type DelimiterMode,
} from './lib/delimitedImport'
import {
  consumeFileHandlerLaunch,
  openWorkbookFile,
  saveWorkbookAs,
  saveWorkbookToHandle,
  supportsFileSystemAccess,
  type OpenedFile,
} from './lib/fileAccess'
import { addRecent, getRecent, type RecentFile } from './lib/recentFiles'
import { documentWindowUrl, registerWindow } from './lib/windowRole'
import { makeBlankWorkbook, type WorkbookData } from './lib/workbook'
import { createDraftStore, useAutosaveTask, useRequestWritePermission } from './lib/autosave'
import './App.css'

export interface CsvSource {
  kind: 'csv' | 'tsv'
  text: string
  delimiterMode: DelimiterMode
  customDelimiter: string
}

function baseName(name: string): string {
  return name.replace(/\.(xlsx|csv|tsv)$/i, '')
}

function extOf(name: string): FileExt {
  const m = /\.(xlsx|csv|tsv)$/i.exec(name)
  return (m ? m[1].toLowerCase() : 'xlsx') as FileExt
}

type FileExt = 'xlsx' | 'csv' | 'tsv'

interface SheetDraft {
  workbook: WorkbookData
  csvSource: CsvSource | null
}

const draftStore = createDraftStore<SheetDraft>('sheets')
const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

// How this window was opened. The first window of the app is the start screen
// (Home); workbooks open in windows of their own, created with ?w=<id> (and
// ?recent=<id> / ?new=1 saying what to put in them). Each workbook window uses
// its id as the key of its draft, so windows don't overwrite one another's.
const START_PARAMS = new URLSearchParams(location.search)
const START_RECENT = START_PARAMS.get('recent')
const OPENS_DOCUMENT = START_PARAMS.has('w') || START_PARAMS.has('recent') || START_PARAMS.has('new')
const WINDOW_ID = START_PARAMS.get('w') ?? crypto.randomUUID()

function updateUrl(change: (params: URLSearchParams) => void) {
  const url = new URL(location.href)
  change(url.searchParams)
  history.replaceState(null, '', url)
}
const DRAFT_DELAY_MS = 300
const FILE_DELAY_MS = 1000
const FILE_MAX_WAIT_MS = 5000

function App() {
  const fileHandleRef = useRef<FileSystemFileHandle | null>(null)
  const [workbook, setWorkbook] = useState<WorkbookData>(() => makeBlankWorkbook())
  const [csvSource, setCsvSource] = useState<CsvSource | null>(null)
  const [fileName, setFileName] = useState('Untitled')
  // True once a real file (or a named draft) is open - 'Untitled' is also a legal
  // file name, so the name alone can't tell us.
  const [hasFile, setHasFile] = useState(false)
  const hasFileRef = useRef(false)
  const [fileExt, setFileExt] = useState<FileExt>('xlsx')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [activeTab, setActiveTab] = useState<RibbonTabId>('home')
  // 'home' = start screen, 'doc' = a workbook window. Without the File System
  // Access API there are no persistent file handles (so no recent files, and no
  // way to hand a file to another window): the app then stays a single editor.
  const [view, setView] = useState<'home' | 'doc'>(OPENS_DOCUMENT || !supportsFileSystemAccess() ? 'doc' : 'home')
  const [blockedLaunch, setBlockedLaunch] = useState<{ name: string; handle: FileSystemFileHandle } | null>(null)
  const [accessNeeded, setAccessNeeded] = useState<RecentFile | null>(null)
  const viewRef = useRef(view)
  const pendingOpenRef = useRef<OpenedFile | null>(null)
  // Filled in further down (they need loadOpenedFile); the startup effect
  // reaches them through these refs.
  const openOpenedRef = useRef<(opened: OpenedFile) => Promise<void>>(async () => undefined)
  const openRecentRef = useRef<(id: string) => Promise<void>>(async () => undefined)

  const workbookRef = useRef(workbook)
  const csvSourceRef = useRef(csvSource)
  const fileNameRef = useRef(fileName)
  const fileExtRef = useRef(fileExt)
  const changeSeqRef = useRef(0)
  const fileOpenedRef = useRef(false)
  const fileDirtyRef = useRef(false)
  const fileModifiedRef = useRef<number | null>(null)
  useEffect(() => {
    workbookRef.current = workbook
    csvSourceRef.current = csvSource
    fileNameRef.current = fileName
    hasFileRef.current = hasFile
    viewRef.current = view
    fileExtRef.current = fileExt
  })

  // Every edit is mirrored to an IndexedDB draft within ~300 ms, so a crash,
  // closed tab or never-saved workbook loses at most a fraction of a second.
  // When the workbook is linked to an .xlsx file we also write that file
  // (debounced, since exporting is heavier) and drop the draft once the file
  // is up to date. A CSV/TSV is never overwritten (see loadOpenedFile), so
  // those only ever get the draft.
  const draftSave = useAutosaveTask(async () => {
    const name = fileNameRef.current
    await draftStore.save({
      name: !hasFileRef.current ? null : `${name}.${fileExtRef.current}`,
      handle: fileHandleRef.current,
      savedAt: Date.now(),
      fileModified: fileModifiedRef.current,
      payload: { workbook: workbookRef.current, csvSource: csvSourceRef.current },
    }, WINDOW_ID)
    if (!fileHandleRef.current) setStatus('Autosaved in this browser')
  }, DRAFT_DELAY_MS)

  // Remember the file's modification time as of our own last read/write, so a
  // later restore can tell whether something else changed the file meanwhile.
  const recordFileState = useCallback(
    async (handle: FileSystemFileHandle) => {
      try {
        fileModifiedRef.current = (await handle.getFile()).lastModified
      } catch {
        fileModifiedRef.current = null
      }
      draftSave.schedule()
    },
    [draftSave],
  )

  const fileSave = useAutosaveTask(async () => {
    const handle = fileHandleRef.current
    if (!handle) return
    const seq = changeSeqRef.current
    if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
      setStatus('Autosaved in this browser — allow file access (or press Save) to write the file')
      return
    }
    const blob = await workbookToXlsxBlob(workbookRef.current)
    await saveWorkbookToHandle(handle, blob)
    await recordFileState(handle)
    if (seq === changeSeqRef.current) {
      fileDirtyRef.current = false
      setStatus('All changes saved')
    }
  }, FILE_DELAY_MS, FILE_MAX_WAIT_MS)

  useRequestWritePermission(
    () => fileHandleRef.current,
    () => {
      if (fileDirtyRef.current) fileSave.schedule()
    },
  )

  const markChanged = useCallback(() => {
    changeSeqRef.current++
    fileDirtyRef.current = true
    draftSave.schedule()
    fileSave.schedule()
  }, [draftSave, fileSave])

  const resetAutosave = useCallback(() => {
    fileDirtyRef.current = false
    draftSave.cancel()
    fileSave.cancel()
  }, [draftSave, fileSave])

  const handleWorkbookChange = useCallback(
    (wb: WorkbookData) => {
      workbookRef.current = wb
      setWorkbook(wb)
      markChanged()
    },
    [markChanged],
  )

  useEffect(() => {
    const flush = () => {
      if (document.visibilityState !== 'hidden') return
      draftSave.flush()
      fileSave.flush()
    }
    document.addEventListener('visibilitychange', flush)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', flush)
      window.removeEventListener('pagehide', flush)
    }
  }, [draftSave, fileSave])

  // Reflect the open file in the window/tab title.
  //
  // In a browser tab the title is "budget.xlsx - Sheets". In an
  // installed app window, Edge/Chromium itself composes the window title
  // (taskbar hover, alt-tab) as "<app name> - <page title>", so the page
  // title there is just the file name — adding the app name again would show
  // it twice. With no file open the title is the app name, which Chromium
  // shows once.
  useEffect(() => {
    const appName = 'Sheets'
    const inAppWindow = !window.matchMedia('(display-mode: browser)').matches
    // The start screen is titled "Sheets - OfficeSuite" (Edge supplies the
    // "Sheets - " part in an installed window, hence just "OfficeSuite" there).
    document.title =
      view === 'home'
        ? inAppWindow
          ? 'OfficeSuite'
          : `${appName} - OfficeSuite`
        : !hasFile
          ? appName
          : inAppWindow
            ? `${fileName}.${fileExt}`
            : `${fileName}.${fileExt} - ${appName}`
  }, [fileName, fileExt, hasFile, view])

  // The grid has its own custom context menu (Cut/Copy/Paste/Clear/Insert…),
  // wired directly onto grid cells in Grid.tsx, which handles and
  // prevents-defaults that case itself. This just suppresses the native
  // browser menu everywhere else in the app shell (ribbon, formula bar,
  // status bar, sheet tabs) — no replacement menu makes sense there.
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => e.preventDefault()
    document.addEventListener('contextmenu', onContextMenu)
    return () => document.removeEventListener('contextmenu', onContextMenu)
  }, [])

  const loadOpenedFile = useCallback(async (opened: OpenedFile) => {
    setBusy(true)
    setStatus('Opening…')
    const isCsv = /\.csv$/i.test(opened.name)
    const isTsv = /\.tsv$/i.test(opened.name)
    fileOpenedRef.current = true
    resetAutosave()
    try {
      if (isCsv || isTsv) {
        // Default to the raw view (one line per row, unsplit) rather than
        // guessing a delimiter — the CSV Tools tab lets the user opt into
        // splitting it once they can see what they're working with.
        const text = decodeDelimitedText(opened.data)
        setWorkbook(rawLinesToWorkbook(text))
        setCsvSource({ kind: isCsv ? 'csv' : 'tsv', text, delimiterMode: 'raw', customDelimiter: '' })
      } else {
        const wb = await xlsxToWorkbook(opened.data)
        setWorkbook(wb)
        setCsvSource(null)
      }
      // A CSV/TSV's file handle isn't reused for Save — the in-memory
      // workbook is saved as .xlsx, and silently overwriting the original
      // text file with xlsx binary content under the same name/handle would
      // corrupt it. Save falls back to Save As, which prompts for a fresh
      // .xlsx name.
      fileHandleRef.current = isCsv || isTsv ? null : opened.handle
      setActiveTab('home')
      setFileName(baseName(opened.name))
      setHasFile(true)
      setFileExt(extOf(opened.name))
      setStatus('Opened')
      // From here on a reload restores this window from its draft, not from
      // the recent-files entry it was opened with.
      updateUrl((p) => p.delete('recent'))
      setAccessNeeded(null)
      if (opened.handle) addRecent(opened.handle).catch(console.error)
      if (fileHandleRef.current) {
        await recordFileState(fileHandleRef.current)
      } else {
        fileModifiedRef.current = null
        draftSave.schedule()
      }
    } catch (err) {
      console.error(err)
      const kind = isCsv ? '.csv' : isTsv ? '.tsv' : '.xlsx'
      setStatus(`Failed to open file: not a valid ${kind}`)
    } finally {
      setBusy(false)
    }
  }, [resetAutosave, draftSave, recordFileState])

  // Restore the last workbook after a reload/relaunch. If it is linked to a
  // file that was modified by something else since we last touched it (and we
  // can read it without prompting), let the user choose which version wins —
  // otherwise the next autosave would silently overwrite the outside change.
  useEffect(() => {
    if (view !== 'doc') return
    let cancelled = false
    ;(async () => {
      const draft = await draftStore.load(WINDOW_ID)
      if (cancelled || fileOpenedRef.current) return
      if (!draft) {
        // Nothing to restore: open what this window was created for.
        const pending = pendingOpenRef.current
        pendingOpenRef.current = null
        if (pending) await openOpenedRef.current(pending)
        else if (START_RECENT) await openRecentRef.current(START_RECENT)
        return
      }
      setWorkbook(draft.payload.workbook)
      setCsvSource(draft.payload.csvSource)
      fileHandleRef.current = draft.handle
      fileModifiedRef.current = draft.fileModified ?? null
      setFileName(draft.name ? baseName(draft.name) : 'Untitled')
      setHasFile(!!draft.name)
      setFileExt(draft.name ? extOf(draft.name) : 'xlsx')
      setStatus('Restored your last document')

      const handle = draft.handle
      if (!handle || draft.fileModified == null) return
      if ((await handle.queryPermission({ mode: 'read' })) !== 'granted') return
      const file = await handle.getFile()
      if (cancelled || fileOpenedRef.current || file.lastModified === draft.fileModified) return
      const useDisk = window.confirm(
        `"${file.name}" was changed outside this app since you last had it open.\n\n` +
          'OK: load the version on disk.\n' +
          'Cancel: keep the version restored here (it will overwrite the file when you next edit).',
      )
      if (useDisk) await loadOpenedFile({ name: file.name, data: await file.arrayBuffer(), handle })
      else await recordFileState(handle)
    })().catch(console.error)
    return () => {
      cancelled = true
    }
  }, [view, loadOpenedFile, recordFileState])

  // Open a file from the recent list (this window was created for it).
  const openRecent = useCallback(
    async (id: string) => {
      const entry = await getRecent(id)
      if (!entry) {
        setStatus('That file is no longer in the recent list')
        return
      }
      const { handle } = entry
      try {
        let permission = await handle.queryPermission({ mode: 'read' })
        // Asking needs a user gesture; the start screen's click normally
        // already granted it for the whole app, so this is the fallback.
        if (permission !== 'granted') permission = await handle.requestPermission({ mode: 'read' }).catch(() => 'prompt' as const)
        if (permission !== 'granted') {
          setAccessNeeded(entry)
          setStatus(`Allow access to ${entry.name}`)
          return
        }
        const file = await handle.getFile()
        await loadOpenedFile({ name: file.name, data: await file.arrayBuffer(), handle })
      } catch (err) {
        console.error(err)
        setStatus(`Could not open ${entry.name} — it may have been moved or deleted`)
      }
    },
    [loadOpenedFile],
  )

  useEffect(() => {
    openOpenedRef.current = loadOpenedFile
    openRecentRef.current = openRecent
  }, [loadOpenedFile, openRecent])

  // A file handed to us by the OS (double click on a .xlsx/.csv/.tsv). If no
  // other window is open, this window becomes the start screen and the file
  // gets a window of its own; otherwise this window simply becomes that file's.
  useEffect(() => {
    consumeFileHandlerLaunch(async (opened) => {
      const first = await registerWindow()
      if (first && viewRef.current === 'home' && opened.handle) {
        const id = await addRecent(opened.handle)
        // Browsers may refuse a window opened without a click; the start
        // screen then offers the file as a button instead.
        if (!window.open(documentWindowUrl({ recent: id }), '_blank')) {
          setBlockedLaunch({ name: opened.name, handle: opened.handle })
        }
        return
      }
      if (viewRef.current === 'doc') {
        await openOpenedRef.current(opened)
      } else {
        pendingOpenRef.current = opened
        setView('doc')
      }
    })
  }, [])

  // Every window counts as open for the "am I the first?" check, and a
  // workbook window always carries its id in the URL (a reload keys on it).
  useEffect(() => {
    void registerWindow()
    draftStore.purgeOlderThan(DRAFT_MAX_AGE_MS).catch(console.error)
  }, [])
  useEffect(() => {
    if (view === 'doc') updateUrl((p) => p.set('w', WINDOW_ID))
  }, [view])

  const handleNew = useCallback(() => {
    fileModifiedRef.current = null
    resetAutosave()
    draftStore.clear(WINDOW_ID).catch(console.error)
    setWorkbook(makeBlankWorkbook())
    setCsvSource(null)
    fileHandleRef.current = null
    setFileName('Untitled')
    setHasFile(false)
    setFileExt('xlsx')
    setActiveTab('home')
    setStatus('New workbook')
  }, [resetAutosave])

  const handleOpen = useCallback(async () => {
    const opened = await openWorkbookFile()
    if (!opened) return
    // The picker only grants read access; asking for write access now, while
    // the click's user activation is still valid, is what lets autosave
    // write back to this file later without another prompt.
    if (/\.xlsx$/i.test(opened.name)) {
      await opened.handle?.requestPermission({ mode: 'readwrite' }).catch(() => undefined)
    }
    await loadOpenedFile(opened)
  }, [loadOpenedFile])

  // Re-splits the original CSV/TSV text with a new delimiter (or back to
  // raw), replacing the current grid content. This is a re-import from the
  // source text, not a transform of the current sheet — any manual edits
  // made since opening are discarded, same as re-running an import wizard.
  const handleDelimiterChange = useCallback(
    (mode: DelimiterMode, custom: string) => {
      if (!csvSource) return
      const char = delimiterModeToChar(mode, custom)
      const wb = char === null ? rawLinesToWorkbook(csvSource.text) : delimitedTextToWorkbook(csvSource.text, char)
      workbookRef.current = wb
      csvSourceRef.current = { ...csvSource, delimiterMode: mode, customDelimiter: custom }
      setWorkbook(wb)
      setCsvSource(csvSourceRef.current)
      markChanged()
      setStatus('Re-split from original file')
    },
    [csvSource, markChanged],
  )

  const handleSave = useCallback(async () => {
    setBusy(true)
    setStatus('Saving…')
    try {
      const blob = await workbookToXlsxBlob(workbook)
      if (fileHandleRef.current) {
        await saveWorkbookToHandle(fileHandleRef.current, blob)
        await recordFileState(fileHandleRef.current)
        setStatus('Saved')
      } else {
        const handle = await saveWorkbookAs(blob, `${fileName}.xlsx`)
        if (handle) {
          fileHandleRef.current = handle
          setFileName(baseName(handle.name))
          setHasFile(true)
          setFileExt('xlsx')
          addRecent(handle).catch(console.error)
          await recordFileState(handle)
          setStatus('Saved')
        } else {
          setStatus(handle === null && blob ? 'Downloaded' : '')
        }
      }
    } catch (err) {
      console.error(err)
      setStatus('Failed to save file')
    } finally {
      setBusy(false)
    }
  }, [workbook, fileName, recordFileState])

  const handleSaveAs = useCallback(async () => {
    setBusy(true)
    setStatus('Saving…')
    try {
      const blob = await workbookToXlsxBlob(workbook)
      const handle = await saveWorkbookAs(blob, `${fileName}.xlsx`)
      if (handle) {
        fileHandleRef.current = handle
        setFileName(baseName(handle.name))
        setHasFile(true)
        setFileExt('xlsx')
        addRecent(handle).catch(console.error)
        await recordFileState(handle)
        setStatus('Saved')
      } else {
        setStatus('Downloaded')
      }
    } catch (err) {
      console.error(err)
      setStatus('Failed to save file')
    } finally {
      setBusy(false)
    }
  }, [workbook, fileName, recordFileState])

  if (view === 'home') {
    return (
      <div className="app">
        <UpdatePrompt />
        <main className="app-main">
          <Home blockedLaunch={blockedLaunch} onClearBlockedLaunch={() => setBlockedLaunch(null)} />
        </main>
      </div>
    )
  }

  return (
    <div className="app">
      <UpdatePrompt />
      {accessNeeded && (
        <div className="access-banner">
          <span>
            Sheets needs your permission to open <strong>{accessNeeded.name}</strong>.
          </span>
          <button
            type="button"
            onClick={async () => {
              const permission = await accessNeeded.handle.requestPermission({ mode: 'read' }).catch(() => 'denied')
              if (permission === 'granted') {
                const file = await accessNeeded.handle.getFile()
                await loadOpenedFile({ name: file.name, data: await file.arrayBuffer(), handle: accessNeeded.handle })
              }
            }}
          >
            Allow and open
          </button>
        </div>
      )}
      <Ribbon
        fileName={fileName}
        status={status}
        busy={busy}
        activeTab={activeTab}
        showCsvTab={csvSource !== null}
        onTabChange={setActiveTab}
        onNew={handleNew}
        onOpen={handleOpen}
        onSave={handleSave}
        onSaveAs={handleSaveAs}
      />
      <main className="app-main">
        <Grid
          workbook={workbook}
          onWorkbookChange={handleWorkbookChange}
          activeTab={activeTab}
          csvSource={csvSource}
          onDelimiterChange={handleDelimiterChange}
        />
      </main>
    </div>
  )
}

export default App
