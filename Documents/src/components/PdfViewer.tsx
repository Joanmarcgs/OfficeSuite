import { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
// Vite ?url import — pdf.js does its parsing off the main thread in a
// Worker, so it needs a real script URL, not a bundled module reference.
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { applyAnnotationsToPdf, type Annotation } from '../lib/annotations'
import { savePdfAs } from '../lib/fileAccess'
import type { RibbonTabId } from './Ribbon'
import DisabledRibbonToolbar from './DisabledRibbonToolbar'
import ChangelogModal from './ChangelogModal'
import MessageModal from './MessageModal'
import './PdfViewer.css'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker

interface PdfViewerProps {
  data: ArrayBuffer
  fileName: string
  activeTab: RibbonTabId
}

type Tool = 'select' | 'text' | 'rect' | 'ellipse'

const MIN_DRAW_SIZE_PX = 4
let nextId = 1

export default function PdfViewer({ data, fileName, activeTab }: PdfViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([])
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [scales, setScales] = useState<number[]>([])
  const [error, setError] = useState<string | null>(null)

  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [tool, setTool] = useState<Tool>('select')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [borderOn, setBorderOn] = useState(true)
  const [borderColor, setBorderColor] = useState('#000000')
  const [fillOn, setFillOn] = useState(true)
  const [fillColor, setFillColor] = useState('#ffff00')
  const [fontSize, setFontSize] = useState(14)
  const [textColor, setTextColor] = useState('#000000')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [showChangelog, setShowChangelog] = useState(false)
  const [showConvertModal, setShowConvertModal] = useState(false)

  // Load the document whenever a new file comes in.
  useEffect(() => {
    let cancelled = false
    setPdf(null)
    setPageCount(0)
    setScales([])
    setError(null)
    setAnnotations([])
    setSelectedId(null)
    setEditingId(null)
    canvasRefs.current = []

    // pdf.js's Worker takes ownership of the ArrayBuffer it's given — copy
    // it so the caller's buffer is never transferred/detached out from
    // under it (e.g. if the app re-renders and passes the same buffer).
    const copy = data.slice(0)

    pdfjsLib
      .getDocument({ data: copy })
      .promise.then((doc) => {
        if (cancelled) return
        setPdf(doc)
        setPageCount(doc.numPages)
      })
      .catch((err) => {
        console.error(err)
        if (!cancelled) setError('Failed to open file: not a valid PDF')
      })

    return () => {
      cancelled = true
    }
  }, [data])

  // Once pageCount is set, React has rendered one <canvas> per page (see
  // JSX below) — only now are canvasRefs actually populated, so rendering
  // has to happen in a separate effect keyed on pageCount, not inline
  // after setPageCount (which wouldn't see the DOM update yet).
  useEffect(() => {
    if (!pdf || pageCount === 0) return
    let cancelled = false

    const run = async () => {
      const containerWidth = containerRef.current?.clientWidth ?? 800
      const nextScales: number[] = []
      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        if (cancelled) return
        const page = await pdf.getPage(pageNum)
        if (cancelled) return
        const baseViewport = page.getViewport({ scale: 1 })
        const scale = Math.max(0.5, Math.min(2, (containerWidth - 48) / baseViewport.width))
        nextScales[pageNum - 1] = scale
        const viewport = page.getViewport({ scale })
        const canvas = canvasRefs.current[pageNum - 1]
        const ctx = canvas?.getContext('2d')
        if (!canvas || !ctx) continue
        canvas.width = viewport.width
        canvas.height = viewport.height
        await page.render({ canvas, canvasContext: ctx, viewport }).promise
      }
      if (!cancelled) setScales(nextScales)
    }

    run().catch((err) => {
      console.error(err)
      if (!cancelled) setError('Failed to render PDF')
    })

    return () => {
      cancelled = true
    }
  }, [pdf, pageCount])

  const updateAnnotation = (id: string, patch: Partial<Annotation>) => {
    setAnnotations((prev) => prev.map((a) => (a.id === id ? ({ ...a, ...patch } as Annotation) : a)))
  }

  const deleteAnnotation = (id: string) => {
    setAnnotations((prev) => prev.filter((a) => a.id !== id))
    if (selectedId === id) setSelectedId(null)
    if (editingId === id) setEditingId(null)
  }

  const createAnnotation = (pageIndex: number, xPt: number, yPt: number, widthPt: number, heightPt: number) => {
    const id = `ann-${nextId++}`
    const base = { id, pageIndex, x: xPt, y: yPt, width: widthPt, height: heightPt }
    let ann: Annotation
    if (tool === 'text') {
      ann = { ...base, type: 'text', text: '', fontSize, color: textColor, border: borderOn, borderColor }
    } else {
      ann = { ...base, type: tool === 'rect' ? 'rect' : 'ellipse', fill: fillOn, fillColor, border: borderOn, borderColor }
    }
    setAnnotations((prev) => [...prev, ann])
    setSelectedId(id)
    if (ann.type === 'text') setEditingId(id)
    setTool('select')
  }

  const handleSaveCopy = async () => {
    setBusy(true)
    setStatus('Exporting…')
    try {
      const blob = await applyAnnotationsToPdf(data, annotations)
      const handle = await savePdfAs(blob, `${fileName} annotated.pdf`)
      setStatus(handle ? 'Saved' : 'Downloaded')
    } catch (err) {
      console.error(err)
      setStatus('Failed to save PDF copy')
    } finally {
      setBusy(false)
    }
  }

  // Style controls in the toolbar are context-sensitive: with an annotation
  // selected, they read/write THAT annotation's own properties directly
  // (so changing color on an existing shape actually recolors it); with
  // nothing selected, they read/write the "defaults for the next thing you
  // draw" state instead, same as before.
  const selectedAnn = annotations.find((a) => a.id === selectedId) ?? null
  const isTextContext = selectedAnn ? selectedAnn.type === 'text' : tool === 'text'
  const isShapeContext = selectedAnn ? selectedAnn.type !== 'text' : tool === 'rect' || tool === 'ellipse'

  const currentBorderOn = selectedAnn ? selectedAnn.border : borderOn
  const currentBorderColor = selectedAnn ? selectedAnn.borderColor : borderColor
  const setCurrentBorderOn = (v: boolean) =>
    selectedAnn ? updateAnnotation(selectedAnn.id, { border: v }) : setBorderOn(v)
  const setCurrentBorderColor = (v: string) =>
    selectedAnn ? updateAnnotation(selectedAnn.id, { borderColor: v }) : setBorderColor(v)

  const currentFillOn = selectedAnn && selectedAnn.type !== 'text' ? selectedAnn.fill : fillOn
  const currentFillColor = selectedAnn && selectedAnn.type !== 'text' ? selectedAnn.fillColor : fillColor
  const setCurrentFillOn = (v: boolean) =>
    selectedAnn && selectedAnn.type !== 'text' ? updateAnnotation(selectedAnn.id, { fill: v }) : setFillOn(v)
  const setCurrentFillColor = (v: string) =>
    selectedAnn && selectedAnn.type !== 'text' ? updateAnnotation(selectedAnn.id, { fillColor: v }) : setFillColor(v)

  const currentFontSize = selectedAnn && selectedAnn.type === 'text' ? selectedAnn.fontSize : fontSize
  const currentTextColor = selectedAnn && selectedAnn.type === 'text' ? selectedAnn.color : textColor
  const setCurrentFontSize = (v: number) =>
    selectedAnn && selectedAnn.type === 'text' ? updateAnnotation(selectedAnn.id, { fontSize: v }) : setFontSize(v)
  const setCurrentTextColor = (v: string) =>
    selectedAnn && selectedAnn.type === 'text' ? updateAnnotation(selectedAnn.id, { color: v }) : setTextColor(v)

  const toolButton = (id: Tool, label: string, title: string) => (
    <button
      type="button"
      className={tool === id ? 'toolbar-btn active' : 'toolbar-btn'}
      onClick={() => {
        setTool(id)
        // Switching to a draw tool means "about to make something new" —
        // drop any selection so the style controls go back to reflecting
        // the new-annotation defaults instead of the just-deselected one.
        if (id !== 'select') setSelectedId(null)
      }}
      title={title}
    >
      {label}
    </button>
  )

  const pdfPageStack = (
    <div className="pdf-viewer-scroll" ref={containerRef}>
      <div className="pdf-viewer-stack">
        {error && <div className="pdf-viewer-error">{error}</div>}
        {!error &&
          Array.from({ length: pageCount }, (_, i) => (
            <div key={i} className="pdf-page-sheet">
              <canvas
                className="pdf-page-canvas"
                ref={(el) => {
                  canvasRefs.current[i] = el
                }}
              />
              {scales[i] != null && (
                <PageOverlay
                  pageIndex={i}
                  scale={scales[i]}
                  tool={tool}
                  annotations={annotations.filter((a) => a.pageIndex === i)}
                  selectedId={selectedId}
                  editingId={editingId}
                  onCreate={(x, y, w, h) => createAnnotation(i, x, y, w, h)}
                  onSelect={setSelectedId}
                  onMove={(id, dxPt, dyPt) => {
                    const ann = annotations.find((a) => a.id === id)
                    if (ann) updateAnnotation(id, { x: ann.x + dxPt, y: ann.y + dyPt })
                  }}
                  onDelete={deleteAnnotation}
                  onEditStart={setEditingId}
                  onEditEnd={() => setEditingId(null)}
                  onTextChange={(id, text) => updateAnnotation(id, { text })}
                />
              )}
            </div>
          ))}
      </div>
    </div>
  )

  if (activeTab !== 'pdf') {
    return (
      <div className="editor-wrapper">
        <DisabledRibbonToolbar tab={activeTab} onShowChangelog={() => setShowChangelog(true)} />
        {pdfPageStack}
        {showChangelog && <ChangelogModal onClose={() => setShowChangelog(false)} />}
      </div>
    )
  }

  return (
    <div className="editor-wrapper">
      <div className="toolbar">
        {toolButton('select', '↖ Select', 'Select and move annotations')}
        {toolButton('text', '🗛 Text', 'Draw a text box')}
        {toolButton('rect', '▭ Rectangle', 'Draw a rectangle')}
        {toolButton('ellipse', '◯ Ellipse', 'Draw an ellipse')}
        <span className="toolbar-sep" />
        <label className="pdf-toolbar-check">
          <input type="checkbox" checked={currentBorderOn} onChange={(e) => setCurrentBorderOn(e.target.checked)} />
          Border
        </label>
        <input
          type="color"
          className="toolbar-color"
          title="Border color"
          value={currentBorderColor}
          onChange={(e) => setCurrentBorderColor(e.target.value)}
        />
        {isShapeContext && (
          <>
            <label className="pdf-toolbar-check">
              <input type="checkbox" checked={currentFillOn} onChange={(e) => setCurrentFillOn(e.target.checked)} />
              Fill
            </label>
            <input
              type="color"
              className="toolbar-color"
              title="Fill color"
              value={currentFillColor}
              onChange={(e) => setCurrentFillColor(e.target.value)}
            />
          </>
        )}
        {isTextContext && (
          <>
            <select
              className="toolbar-select toolbar-select-narrow"
              title="Font size"
              value={currentFontSize}
              onChange={(e) => setCurrentFontSize(Number(e.target.value))}
            >
              {[10, 12, 14, 16, 18, 24, 32].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <input
              type="color"
              className="toolbar-color"
              title="Text color"
              value={currentTextColor}
              onChange={(e) => setCurrentTextColor(e.target.value)}
            />
          </>
        )}
        {selectedAnn && <span className="pdf-toolbar-status">Editing selected {selectedAnn.type}</span>}
        <span className="toolbar-sep" />
        <button type="button" className="toolbar-btn" disabled={busy} onClick={handleSaveCopy}>
          Save as PDF copy…
        </button>
        {status && <span className="pdf-toolbar-status">{status}</span>}
        <button
          type="button"
          className="toolbar-btn pdf-toolbar-convert"
          onClick={() => setShowConvertModal(true)}
        >
          Convert to editable
        </button>
      </div>
      {pdfPageStack}
      {showConvertModal && (
        <MessageModal
          title="Convert to editable"
          message="To be implemented."
          onClose={() => setShowConvertModal(false)}
        />
      )}
    </div>
  )
}

interface PageOverlayProps {
  pageIndex: number
  scale: number
  tool: Tool
  annotations: Annotation[]
  selectedId: string | null
  editingId: string | null
  onCreate: (xPt: number, yPt: number, widthPt: number, heightPt: number) => void
  onSelect: (id: string | null) => void
  onMove: (id: string, dxPt: number, dyPt: number) => void
  onDelete: (id: string) => void
  onEditStart: (id: string) => void
  onEditEnd: () => void
  onTextChange: (id: string, text: string) => void
}

// One absolutely-positioned layer per page, over its canvas, handling both
// draw-to-create (when a shape/text tool is active) and select/move/delete
// of existing annotations. Screen px <-> PDF points conversion always goes
// through `scale`, so annotations stay correctly placed regardless of the
// page's current fit-width scale.
function PageOverlay({
  scale,
  tool,
  annotations,
  selectedId,
  editingId,
  onCreate,
  onSelect,
  onMove,
  onDelete,
  onEditStart,
  onEditEnd,
  onTextChange,
}: PageOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const drawStart = useRef<{ x: number; y: number } | null>(null)

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool === 'select') {
      // A click that reaches the overlay itself (not stopped by an
      // annotation's own pointerdown handler) means empty space was
      // clicked — deselect whatever was selected, if anything.
      onSelect(null)
      return
    }
    const rect = overlayRef.current!.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    drawStart.current = { x, y }
    setDraft({ x, y, w: 0, h: 0 })
    overlayRef.current!.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawStart.current) return
    const rect = overlayRef.current!.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const start = drawStart.current
    setDraft({
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      w: Math.abs(x - start.x),
      h: Math.abs(y - start.y),
    })
  }

  const handlePointerUp = () => {
    if (!drawStart.current || !draft) {
      drawStart.current = null
      setDraft(null)
      return
    }
    if (draft.w >= MIN_DRAW_SIZE_PX && draft.h >= MIN_DRAW_SIZE_PX) {
      onCreate(draft.x / scale, draft.y / scale, draft.w / scale, draft.h / scale)
    }
    drawStart.current = null
    setDraft(null)
  }

  return (
    <div
      ref={overlayRef}
      className="pdf-annotation-layer"
      style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {draft && (
        <div
          className="pdf-annotation-draft"
          style={{ left: draft.x, top: draft.y, width: draft.w, height: draft.h }}
        />
      )}
      {annotations.map((ann) => (
        <AnnotationView
          key={ann.id}
          ann={ann}
          scale={scale}
          selected={selectedId === ann.id}
          editing={editingId === ann.id}
          onSelect={() => onSelect(ann.id)}
          onMove={(dx, dy) => onMove(ann.id, dx / scale, dy / scale)}
          onDelete={() => onDelete(ann.id)}
          onEditStart={() => onEditStart(ann.id)}
          onEditEnd={onEditEnd}
          onTextChange={(text) => onTextChange(ann.id, text)}
        />
      ))}
    </div>
  )
}

interface AnnotationViewProps {
  ann: Annotation
  scale: number
  selected: boolean
  editing: boolean
  onSelect: () => void
  onMove: (dxPx: number, dyPx: number) => void
  onDelete: () => void
  onEditStart: () => void
  onEditEnd: () => void
  onTextChange: (text: string) => void
}

function AnnotationView({ ann, scale, selected, editing, onSelect, onMove, onDelete, onEditStart, onEditEnd, onTextChange }: AnnotationViewProps) {
  const dragStart = useRef<{ x: number; y: number } | null>(null)
  const lastPos = useRef<{ x: number; y: number } | null>(null)
  const moved = useRef(false)
  // Click-to-edit needs to know whether the box was *already* selected before
  // this pointerdown (a fresh click should only select; a click on an
  // already-selected text box should jump straight into edit mode) — a ref
  // synced from the prop, since the `selected` prop hasn't been re-rendered
  // with this click's own onSelect() yet by the time pointerdown fires.
  const wasSelected = useRef(selected)
  const textRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    wasSelected.current = selected
  }, [selected])

  useEffect(() => {
    if (editing && textRef.current) {
      textRef.current.focus()
    }
  }, [editing])

  const style: React.CSSProperties = {
    position: 'absolute',
    left: ann.x * scale,
    top: ann.y * scale,
    width: ann.width * scale,
    height: ann.height * scale,
  }

  const pendingEdit = useRef(false)

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editing) return
    e.stopPropagation()
    pendingEdit.current = ann.type === 'text' && wasSelected.current
    onSelect()
    dragStart.current = { x: e.clientX, y: e.clientY }
    lastPos.current = { x: e.clientX, y: e.clientY }
    moved.current = false
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart.current || !lastPos.current) return
    if (!moved.current) {
      // Ignore sub-threshold jitter so a plain click doesn't nudge the box
      // by a stray pixel before it's recognized as a click, not a drag.
      const totalDx = e.clientX - dragStart.current.x
      const totalDy = e.clientY - dragStart.current.y
      if (Math.abs(totalDx) < 3 && Math.abs(totalDy) < 3) return
      moved.current = true
    }
    const dx = e.clientX - lastPos.current.x
    const dy = e.clientY - lastPos.current.y
    if (dx === 0 && dy === 0) return
    onMove(dx, dy)
    lastPos.current = { x: e.clientX, y: e.clientY }
  }

  const handlePointerUp = () => {
    const wasClick = !!dragStart.current && !moved.current
    dragStart.current = null
    lastPos.current = null
    if (wasClick && pendingEdit.current) {
      onEditStart()
    }
    pendingEdit.current = false
  }

  if (ann.type === 'text') {
    return (
      <div
        className={selected ? 'pdf-annotation pdf-annotation-text selected' : 'pdf-annotation pdf-annotation-text'}
        style={{
          ...style,
          border: ann.border ? `1.5px solid ${ann.borderColor}` : '1.5px dashed transparent',
          color: ann.color,
          fontSize: ann.fontSize * scale,
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={onEditStart}
      >
        <div
          ref={textRef}
          className="pdf-annotation-text-inner"
          contentEditable={editing}
          suppressContentEditableWarning
          onBlur={(e) => {
            onTextChange(e.currentTarget.textContent ?? '')
            onEditEnd()
          }}
        >
          {ann.text}
        </div>
        {selected && !editing && (
          <button
            type="button"
            className="pdf-annotation-delete"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onDelete}
          >
            ×
          </button>
        )}
      </div>
    )
  }

  return (
    <div
      className={selected ? 'pdf-annotation selected' : 'pdf-annotation'}
      style={{
        ...style,
        borderRadius: ann.type === 'ellipse' ? '50%' : 0,
        border: ann.border ? `1.5px solid ${ann.borderColor}` : 'none',
        background: ann.fill ? ann.fillColor : 'transparent',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {selected && (
        <button
          type="button"
          className="pdf-annotation-delete"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onDelete}
        >
          ×
        </button>
      )}
    </div>
  )
}
