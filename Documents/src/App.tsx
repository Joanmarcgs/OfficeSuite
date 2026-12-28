import { useCallback, useEffect, useRef, useState } from 'react'
import type { Editor as TiptapEditor } from '@tiptap/react'
import type { JSONContent } from '@tiptap/core'
import Editor, { type EditorHandle } from './components/Editor'
import Ribbon, { type RibbonTabId } from './components/Ribbon'
import PdfViewer from './components/PdfViewer'
import UpdatePrompt from './components/UpdatePrompt'
import { docxToJson } from './lib/docxImport'
import { editorJsonToDocxBlob } from './lib/docxExport'
import { editorJsonToPdfBlob } from './lib/pdfExport'
import {
  consumeFileHandlerLaunch,
  openDocxOrPdfFile,
  saveDocxAs,
  saveDocxToHandle,
  savePdfAs,
  type OpenedFile,
} from './lib/fileAccess'
import { DEFAULT_PAGE_SETTINGS, type PageSettings } from './lib/pageSettings'
import { createDraftStore, useAutosaveTask, useRequestWritePermission } from './lib/autosave'
import './App.css'

function baseName(name: string): string {
  return name.replace(/\.(docx|pdf)$/i, '')
}

interface DocDraft {
  doc: JSONContent
  pageSettings: PageSettings
}

const draftStore = createDraftStore<DocDraft>('documents')
const DRAFT_DELAY_MS = 300
const FILE_DELAY_MS = 1000
const FILE_MAX_WAIT_MS = 5000

function App() {
  const editorRef = useRef<EditorHandle>(null)
  const tiptapRef = useRef<TiptapEditor | null>(null)
  const fileHandleRef = useRef<FileSystemFileHandle | null>(null)
  const [fileName, setFileName] = useState('Untitled')
  // True once a real file (or a named draft) is open — "Untitled" is also a legal
  // file name, so the name alone can't tell us.
  const [hasFile, setHasFile] = useState(false)
  const hasFileRef = useRef(false)
  const [fileExt, setFileExt] = useState<'docx' | 'pdf'>('docx')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [pageSettings, setPageSettings] = useState<PageSettings>(DEFAULT_PAGE_SETTINGS)
  const [activeTab, setActiveTab] = useState<RibbonTabId>('home')
  const [mode, setMode] = useState<'docx' | 'pdf'>('docx')
  const [pdfData, setPdfData] = useState<ArrayBuffer | null>(null)
  const [editorReady, setEditorReady] = useState(false)

  const pageSettingsRef = useRef(pageSettings)
  const modeRef = useRef(mode)
  const fileNameRef = useRef(fileName)
  const changeSeqRef = useRef(0)
  const replacingContentRef = useRef(false)
  const fileOpenedRef = useRef(false)
  const fileDirtyRef = useRef(false)
  const fileModifiedRef = useRef<number | null>(null)
  useEffect(() => {
    pageSettingsRef.current = pageSettings
    modeRef.current = mode
    fileNameRef.current = fileName
    hasFileRef.current = hasFile
  })

  // Replacing the whole document programmatically (open/new/restore) must not
  // count as an edit, or opening a file would immediately rewrite it.
  const replaceContent = useCallback((doc: JSONContent) => {
    replacingContentRef.current = true
    try {
      editorRef.current?.setContent(doc)
    } finally {
      replacingContentRef.current = false
    }
  }, [])

  // Every edit is mirrored to an IndexedDB draft within ~300 ms, so a crash,
  // closed tab or never-saved document loses at most a fraction of a second.
  // When the document is linked to a file we also write the .docx itself
  // (debounced, since exporting is heavier) and drop the draft once the file
  // is up to date.
  const draftSave = useAutosaveTask(async () => {
    if (modeRef.current !== 'docx' || !tiptapRef.current) return
    const name = fileNameRef.current
    await draftStore.save({
      name: !hasFileRef.current ? null : `${name}.docx`,
      handle: fileHandleRef.current,
      savedAt: Date.now(),
      fileModified: fileModifiedRef.current,
      payload: { doc: tiptapRef.current.getJSON(), pageSettings: pageSettingsRef.current },
    })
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
    if (!handle || modeRef.current !== 'docx' || !tiptapRef.current) return
    const seq = changeSeqRef.current
    if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
      setStatus('Autosaved in this browser — allow file access (or press Save) to write the file')
      return
    }
    const blob = await editorJsonToDocxBlob(tiptapRef.current.getJSON(), pageSettingsRef.current)
    await saveDocxToHandle(handle, blob)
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
    if (replacingContentRef.current || modeRef.current !== 'docx') return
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

  const handlePageSettingsChange = useCallback(
    (settings: PageSettings) => {
      pageSettingsRef.current = settings
      setPageSettings(settings)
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

  const loadOpenedFile = useCallback(async (opened: OpenedFile) => {
    setBusy(true)
    setStatus('Opening…')
    fileOpenedRef.current = true
    try {
      const { doc, warnings, pageSettings: openedPageSettings } = await docxToJson(opened.data)
      resetAutosave()
      replaceContent(doc)
      setPageSettings(openedPageSettings ?? DEFAULT_PAGE_SETTINGS)
      fileHandleRef.current = opened.handle
      setMode('docx')
      setActiveTab('home')
      setFileName(baseName(opened.name))
      setHasFile(true)
      setFileExt('docx')
      setStatus(warnings.length ? `Opened with ${warnings.length} formatting warning(s)` : 'Opened')
      if (opened.handle) {
        await recordFileState(opened.handle)
      } else {
        fileModifiedRef.current = null
        draftSave.schedule()
      }
    } catch (err) {
      console.error(err)
      setStatus('Failed to open file: not a valid .docx')
    } finally {
      setBusy(false)
    }
  }, [replaceContent, resetAutosave, draftSave, recordFileState])

  // Restore the last document after a reload/relaunch. If it is linked to a
  // file that was modified by something else since we last touched it (and we
  // can read it without prompting), let the user choose which version wins —
  // otherwise the next autosave would silently overwrite the outside change.
  useEffect(() => {
    if (!editorReady) return
    let cancelled = false
    ;(async () => {
      const draft = await draftStore.load()
      if (cancelled || !draft || fileOpenedRef.current) return
      replaceContent(draft.payload.doc)
      setPageSettings(draft.payload.pageSettings)
      fileHandleRef.current = draft.handle
      fileModifiedRef.current = draft.fileModified ?? null
      setFileName(draft.name ? baseName(draft.name) : 'Untitled')
      setHasFile(!!draft.name)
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
  }, [editorReady, replaceContent, loadOpenedFile, recordFileState])

  const loadOpenedPdf = useCallback(
    (opened: OpenedFile) => {
      fileOpenedRef.current = true
      resetAutosave()
      fileHandleRef.current = null
      setPdfData(opened.data)
      setMode('pdf')
      setActiveTab('pdf')
      setFileName(baseName(opened.name))
      setHasFile(true)
      setFileExt('pdf')
      setStatus('Opened (read-only)')
    },
    [resetAutosave],
  )

  // The document's own custom context menu (Cut/Copy/Paste/Bold/...) is
  // wired directly into the editor (see Editor.tsx's editorProps), which
  // handles and prevents-defaults that case itself. This just suppresses
  // the native browser menu everywhere else in the app shell (ribbon,
  // status bar, PDF viewer chrome) — no replacement menu makes sense there.
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => e.preventDefault()
    document.addEventListener('contextmenu', onContextMenu)
    return () => document.removeEventListener('contextmenu', onContextMenu)
  }, [])

  // Reflect the open file in the window/tab title.
  //
  // In a browser tab the title is "report.docx - Docs". In an
  // installed app window, Edge/Chromium itself composes the window title
  // (taskbar hover, alt-tab) as "<app name> - <page title>", so the page
  // title there is just the file name — adding the app name again would show
  // it twice. With no file open the title is the app name, which Chromium
  // shows once.
  useEffect(() => {
    const appName = 'Docs'
    const inAppWindow = !window.matchMedia('(display-mode: browser)').matches
    const title = !hasFile ? appName : inAppWindow ? `${fileName}.${fileExt}` : `${fileName}.${fileExt} - ${appName}`
    document.title = title
  }, [fileName, fileExt, hasFile])

  useEffect(() => {
    consumeFileHandlerLaunch((opened) => {
      if (/\.pdf$/i.test(opened.name)) {
        loadOpenedPdf(opened)
      } else {
        loadOpenedFile(opened)
      }
    })
  }, [loadOpenedFile, loadOpenedPdf])

  const handleNew = useCallback(() => {
    setMode('docx')
    setActiveTab('home')
    setPdfData(null)
    fileModifiedRef.current = null
    resetAutosave()
    draftStore.clear().catch(console.error)
    replaceContent({ type: 'doc', content: [{ type: 'paragraph' }] })
    fileHandleRef.current = null
    setFileName('Untitled')
    setHasFile(false)
    setFileExt('docx')
    setPageSettings(DEFAULT_PAGE_SETTINGS)
    setStatus('New document')
  }, [replaceContent, resetAutosave])

  // One Open action for both formats — the file picker accepts .docx and
  // .pdf together, and the result's extension decides which mode to load
  // it into (same check the launchQueue file-handler path already uses).
  const handleOpen = useCallback(async () => {
    const opened = await openDocxOrPdfFile()
    if (!opened) return
    if (/\.pdf$/i.test(opened.name)) {
      setBusy(true)
      setStatus('Opening…')
      try {
        loadOpenedPdf(opened)
      } finally {
        setBusy(false)
      }
    } else {
      setMode('docx')
      setActiveTab('home')
      setPdfData(null)
      // The picker only grants read access; asking for write access now, while
      // the click's user activation is still valid, is what lets autosave
      // write back to this file later without another prompt.
      await opened.handle?.requestPermission({ mode: 'readwrite' }).catch(() => undefined)
      await loadOpenedFile(opened)
    }
  }, [loadOpenedFile, loadOpenedPdf])

  const handleSaveAsPdf = useCallback(async () => {
    if (!tiptapRef.current || mode !== 'docx') return
    setBusy(true)
    setStatus('Exporting…')
    try {
      const blob = await editorJsonToPdfBlob(tiptapRef.current.getJSON(), pageSettings)
      const handle = await savePdfAs(blob, `${fileName}.pdf`)
      setStatus(handle ? 'Saved' : 'Downloaded')
    } catch (err) {
      console.error(err)
      setStatus('Failed to export PDF')
    } finally {
      setBusy(false)
    }
  }, [fileName, pageSettings, mode])

  const handleSave = useCallback(async () => {
    if (!tiptapRef.current) return
    setBusy(true)
    setStatus('Saving…')
    try {
      const blob = await editorJsonToDocxBlob(tiptapRef.current.getJSON(), pageSettings)
      if (fileHandleRef.current) {
        await saveDocxToHandle(fileHandleRef.current, blob)
        await recordFileState(fileHandleRef.current)
        setStatus('Saved')
      } else {
        const handle = await saveDocxAs(blob, `${fileName}.docx`)
        if (handle) {
          fileHandleRef.current = handle
          setFileName(baseName(handle.name))
          setHasFile(true)
          setFileExt('docx')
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
  }, [fileName, pageSettings, recordFileState])

  const handleSaveAs = useCallback(async () => {
    if (!tiptapRef.current) return
    setBusy(true)
    setStatus('Saving…')
    try {
      const blob = await editorJsonToDocxBlob(tiptapRef.current.getJSON(), pageSettings)
      const handle = await saveDocxAs(blob, `${fileName}.docx`)
      if (handle) {
        fileHandleRef.current = handle
        setFileName(baseName(handle.name))
        setHasFile(true)
        setFileExt('docx')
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
  }, [fileName, pageSettings, recordFileState])

  return (
    <div className="app">
      <UpdatePrompt />
      <Ribbon
        fileName={fileName}
        status={status}
        busy={busy}
        activeTab={activeTab}
        mode={mode}
        onTabChange={setActiveTab}
        onNew={handleNew}
        onOpen={handleOpen}
        onSave={handleSave}
        onSaveAs={handleSaveAs}
        onSaveAsPdf={handleSaveAsPdf}
      />
      <main className="app-main">
        {mode === 'pdf' && pdfData ? (
          <PdfViewer data={pdfData} fileName={fileName} activeTab={activeTab} />
        ) : (
          <Editor
            ref={editorRef}
            onReady={(editor) => {
              tiptapRef.current = editor
              setEditorReady(true)
            }}
            onDocChange={markChanged}
            pageSettings={pageSettings}
            onPageSettingsChange={handlePageSettingsChange}
            activeTab={activeTab}
          />
        )}
      </main>
    </div>
  )
}

export default App
