import { useEditor, EditorContent, type Editor as TiptapEditor } from '@tiptap/react'
import type { JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { TextStyleKit } from '@tiptap/extension-text-style'
import TextAlign from '@tiptap/extension-text-align'
import Highlight from '@tiptap/extension-highlight'
import { Table } from '@tiptap/extension-table'
import TableRow from '@tiptap/extension-table-row'
import TableCell from '@tiptap/extension-table-cell'
import TableHeader from '@tiptap/extension-table-header'
import CharacterCount from '@tiptap/extension-character-count'
import { useEffect, useImperativeHandle, forwardRef, useState, useRef, useMemo, type CSSProperties, type ReactElement } from 'react'
import { ImageWithSize } from '../lib/ImageWithSize'
import { queryLocalFontFamilies, FALLBACK_FONTS } from '../lib/localFonts'
import { getEffectiveTextStyle, DEFAULT_EFFECTIVE_STYLE, type EffectiveTextStyle } from '../lib/cursorFormatting'
import Ruler from './Ruler'
import PageSetup from './PageSetup'
import StatusBar from './StatusBar'
import ChangelogModal from './ChangelogModal'
import { type PageSettings, pageDimensionsIn, inchesToPx, rulerUnit } from '../lib/pageSettings'
import { createPaginationExtension, triggerPaginationRecompute } from '../lib/PaginationExtension'
import { createFormattingMarksExtension, triggerFormattingMarksRefresh } from '../lib/FormattingMarksExtension'
import { PageBreakExtension } from '../lib/PageBreakExtension'
import { HardBreakBackspaceFix } from '../lib/HardBreakBackspaceFix'
import type { PaginationGeometry, TableSplit } from '../lib/pagination'
import type { RibbonTabId } from './Ribbon'
import { APP_VERSION, APP_BUILD } from '../lib/version'
import TableSplitOverlay from './TableSplitOverlay'
import EditorContextMenu from './EditorContextMenu'
import './Editor.css'

const PAGE_GAP_PX = 24
const RULER_THICKNESS_PX = 20
const RULER_TO_PAGE_GAP_PX = 4
// Absolutely-positioned children are placed relative to the nearest
// positioned ancestor's padding edge, i.e. they ignore that ancestor's own
// padding — .page-stack has 24px padding, so anything meant to line up
// with the page sheets (which live inside .page-backdrop, itself offset by
// this same amount) needs to add it back in explicitly.
const PAGE_STACK_PADDING_PX = 24

const TAB_PLACEHOLDERS: Partial<Record<RibbonTabId, string>> = {
  references: 'You opened the References toolbar, this will be used for table of contents, footnotes and citations. Right now it is empty.',
  review: 'You opened the Review toolbar, this will be used for comments, track changes and spell check. Right now it is empty.',
  view: 'You opened the View toolbar, this will be used for zoom, gridlines and ruler visibility. Right now it is empty.',
  help: `You opened the Help toolbar, this will be used for documentation, shortcuts and support. Right now it just shows the app version — check this after updating to confirm you're on the latest build.`,
}

function computeGeometry(pageSettings: PageSettings, zoomPercent: number): PaginationGeometry {
  const { height } = pageDimensionsIn(pageSettings)
  return {
    pageHeightPx: inchesToPx(height),
    marginTopPx: inchesToPx(pageSettings.margins.top),
    marginBottomPx: inchesToPx(pageSettings.margins.bottom),
    gapPx: PAGE_GAP_PX,
    zoomPercent,
  }
}

export interface EditorHandle {
  getEditor: () => TiptapEditor | null
  setContent: (doc: JSONContent) => void
}

interface EditorProps {
  onReady?: (editor: TiptapEditor) => void
  onDocChange?: () => void
  pageSettings: PageSettings
  onPageSettingsChange: (settings: PageSettings) => void
  activeTab: RibbonTabId
}

const FONT_SIZES = ['8', '9', '10', '11', '12', '14', '16', '18', '20', '24', '28', '32', '36', '48']

const Editor = forwardRef<EditorHandle, EditorProps>(({ onReady, onDocChange, pageSettings, onPageSettingsChange, activeTab }, ref) => {
  const [fontFamilies, setFontFamilies] = useState<string[]>(FALLBACK_FONTS)
  const [pageCount, setPageCount] = useState(1)
  const [pageExtraHeights, setPageExtraHeights] = useState<number[]>([0])
  const [tableSplits, setTableSplits] = useState<TableSplit[]>([])
  const [activeTablePos, setActiveTablePos] = useState<number | null>(null)
  const [pagesMode, setPagesMode] = useState(true)
  const [showFormattingMarks, setShowFormattingMarks] = useState(false)
  const [zoomPercent, setZoomPercent] = useState(100)
  const [currentPage, setCurrentPage] = useState(1)
  const [showChangelog, setShowChangelog] = useState(false)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const geometryRef = useRef<PaginationGeometry>(computeGeometry(pageSettings, zoomPercent))
  const pagesModeRef = useRef(pagesMode)
  const formattingMarksRef = useRef(showFormattingMarks)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    queryLocalFontFamilies().then(setFontFamilies)
  }, [])

  // Stable across renders: useEditor compares the extensions array by
  // reference (per-extension) and calls editor.setOptions()/rebuilds
  // plugins whenever it looks different, which would otherwise happen on
  // every render (e.g. every keystroke) and reset the pagination plugin's
  // internal state. geometryRef/setPageCount are themselves stable, so a
  // fresh array here would only add churn, not correctness.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const extensions = useMemo(
    () => [
      StarterKit,
      Subscript,
      Superscript,
      ImageWithSize,
      TextStyleKit,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Highlight.configure({ multicolor: true }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      CharacterCount,
      createPaginationExtension(geometryRef, pagesModeRef, (count, extras, splits) => {
        setPageCount(count)
        setPageExtraHeights(extras)
        setTableSplits(splits)
      }),
      createFormattingMarksExtension(formattingMarksRef),
      PageBreakExtension,
      HardBreakBackspaceFix,
    ],
    [],
  )

  const editor = useEditor({
    extensions,
    content: '<p></p>',
    editorProps: {
      handleDOMEvents: {
        // Swaps the native browser context menu for our own Word-like one
        // (Cut/Copy/Paste/Bold/Italic/Underline/Select All) — see
        // EditorContextMenu.tsx. Returning true tells ProseMirror this
        // event is fully handled, so it doesn't also try to interpret it.
        contextmenu: (_view, event) => {
          event.preventDefault()
          setContextMenu({ x: event.clientX, y: event.clientY })
          return true
        },
      },
    },
  })

  useEffect(() => {
    if (editor) onReady?.(editor)
  }, [editor, onReady])

  const onDocChangeRef = useRef(onDocChange)
  useEffect(() => {
    onDocChangeRef.current = onDocChange
  })
  useEffect(() => {
    if (!editor) return
    const handle = () => onDocChangeRef.current?.()
    editor.on('update', handle)
    return () => {
      editor.off('update', handle)
    }
  }, [editor])

  // Computed from an editor event subscription (not inline during React's
  // render phase): `editor.view.domAtPos` can return a node that's
  // mid-detach during a render pass, and getComputedStyle on a disconnected
  // node silently returns empty strings — reading it here, after the
  // transaction has fully settled, avoids that.
  const [effectiveStyle, setEffectiveStyle] = useState<EffectiveTextStyle>(DEFAULT_EFFECTIVE_STYLE)
  useEffect(() => {
    if (!editor) return
    const update = () => setEffectiveStyle(getEffectiveTextStyle(editor))
    update()
    editor.on('transaction', update)
    return () => {
      editor.off('transaction', update)
    }
  }, [editor])

  // Which split table (if any) the cursor is currently inside — that table
  // shows its real, continuously-editable rendering; every other split
  // table shows the read-only paginated preview (see TableSplitOverlay).
  useEffect(() => {
    if (!editor) return
    const update = () => {
      const { $from } = editor.state.selection
      let pos: number | null = null
      for (let d = $from.depth; d >= 0; d--) {
        if ($from.node(d).type.name === 'table') {
          pos = $from.before(d)
          break
        }
      }
      setActiveTablePos(pos)
    }
    update()
    editor.on('selectionUpdate', update)
    editor.on('transaction', update)
    return () => {
      editor.off('selectionUpdate', update)
      editor.off('transaction', update)
    }
  }, [editor])

  useEffect(() => {
    geometryRef.current = computeGeometry(pageSettings, zoomPercent)
    if (editor) triggerPaginationRecompute(editor.view)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, pageSettings])

  useEffect(() => {
    pagesModeRef.current = pagesMode
    if (editor) triggerPaginationRecompute(editor.view)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, pagesMode])

  useEffect(() => {
    // measure() reads getBoundingClientRect() (see pagination.ts), which
    // scales with this same CSS `zoom` — geometryRef's zoomPercent has to
    // track it and a recompute has to actually re-run, or breaks computed
    // at the previous zoom level keep being used as the zoom-corrected
    // math silently divides by the wrong factor.
    geometryRef.current = computeGeometry(pageSettings, zoomPercent)
    if (editor) triggerPaginationRecompute(editor.view)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, zoomPercent])

  useEffect(() => {
    formattingMarksRef.current = showFormattingMarks
    if (editor) {
      triggerFormattingMarksRefresh(editor.view)
      // The marks themselves are zero-width/zero-height by design (see
      // Editor.css's .fm-break/.fm-para-end comment) so they don't force a
      // re-wrap — but toggling them still changes the DOM (decorations
      // added/removed), and pagination only recomputes on its own dirty
      // flag (docChanged or an explicit force). Without this, turning marks
      // on/off left page breaks measured against whichever state happened
      // to be on screen the last time something else triggered a
      // recompute — usually harmless since the marks add ~0px, but on a
      // large document with borderline wrapping it could drift by a few px
      // per row, compounding into real (if now much smaller) overflow.
      triggerPaginationRecompute(editor.view)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, showFormattingMarks])

  useImperativeHandle(ref, () => ({
    getEditor: () => editor,
    setContent: (doc: JSONContent) => editor?.commands.setContent(doc),
  }))

  // Tracks "current page" by scroll position (which page's Y-range contains
  // the viewport center), not the cursor — simpler, and always correct even
  // when just scrolling to read without touching the cursor.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !pagesMode) return
    // scrollTop is in real rendered pixels, which under CSS `zoom` are
    // already scaled — page boundaries must match that, not the logical
    // (pre-zoom) pageHeightPx used for pagination measurement. Boundaries
    // also aren't evenly spaced once a page has grown via pageExtraHeights
    // (an unsplittable oversized table/image), so this walks cumulative
    // per-page tops rather than dividing by one fixed stride.
    const stridePx = geometryRef.current.pageHeightPx + PAGE_GAP_PX
    const pageTopsPx: number[] = []
    let cumulativeExtra = 0
    for (let i = 0; i < pageCount; i++) {
      pageTopsPx.push((i * stridePx + cumulativeExtra) * (zoomPercent / 100))
      cumulativeExtra += pageExtraHeights[i] ?? 0
    }
    const onScroll = () => {
      const centerY = el.scrollTop + el.clientHeight / 2 - PAGE_STACK_PADDING_PX * (zoomPercent / 100)
      let page = 1
      for (let i = 0; i < pageTopsPx.length; i++) {
        if (centerY >= pageTopsPx[i]) page = i + 1
      }
      setCurrentPage(Math.min(pageCount, page))
    }
    onScroll()
    el.addEventListener('scroll', onScroll)
    return () => el.removeEventListener('scroll', onScroll)
  }, [pagesMode, pageCount, pageExtraHeights, pageSettings, zoomPercent])

  if (!editor) return null

  const button = (
    label: string,
    active: boolean,
    onClick: () => void,
    title: string,
    disabled = false,
  ) => (
    <button
      type="button"
      className={active ? 'toolbar-btn active' : 'toolbar-btn'}
      onClick={onClick}
      title={title}
      disabled={disabled}
    >
      {label}
    </button>
  )


  const { width: pageWidthIn, height: pageHeightIn } = pageDimensionsIn(pageSettings)
  const pageWidthPx = inchesToPx(pageWidthIn)
  const pageHeightPx = inchesToPx(pageHeightIn)
  const unit = rulerUnit(pageSettings.pageSize)
  const { margins } = pageSettings

  const setMargins = (patch: Partial<typeof margins>) =>
    onPageSettingsChange({ ...pageSettings, margins: { ...margins, ...patch } })

  const pageStackStyle = {
    '--page-width': `${pageWidthPx}px`,
    '--page-height': `${pageHeightPx}px`,
    '--page-margin-top': `${inchesToPx(margins.top)}px`,
    '--page-margin-right': `${inchesToPx(margins.right)}px`,
    '--page-margin-bottom': `${inchesToPx(margins.bottom)}px`,
    '--page-margin-left': `${inchesToPx(margins.left)}px`,
    // CSS `zoom` (not `transform: scale`) so layout actually reflows at the
    // scaled size — the pagination measurement in pagination.ts reads real
    // offsetHeight, which only stays correct under `zoom`.
    zoom: zoomPercent / 100,
  } as CSSProperties

  const horizontalRuler = (onMarginStartChange: (v: number) => void, onMarginEndChange: (v: number) => void) => (
    <Ruler
      orientation="horizontal"
      lengthIn={pageWidthIn}
      marginStartIn={margins.left}
      marginEndIn={margins.right}
      unit={unit}
      onMarginStartChange={onMarginStartChange}
      onMarginEndChange={onMarginEndChange}
    />
  )

  const verticalRuler = (onMarginStartChange: (v: number) => void, onMarginEndChange: (v: number) => void) => (
    <Ruler
      orientation="vertical"
      lengthIn={pageHeightIn}
      marginStartIn={margins.top}
      marginEndIn={margins.bottom}
      unit={unit}
      onMarginStartChange={onMarginStartChange}
      onMarginEndChange={onMarginEndChange}
    />
  )

  const editorContentClassName = showFormattingMarks ? 'editor-content show-formatting-marks' : 'editor-content'

  // Page N's sheet must grow (and every later page shift down) by page N's
  // pageExtraHeights entry — a table/image too tall to fit but not
  // splittable (see pagination.ts) — or its overflow visually spills past
  // the fixed-height sheet into the next page's space. pageTops[i] is the
  // cumulative offset that keeps the backdrop's sheets aligned with where
  // the real in-flow content (which the pagination spacer already pushes
  // down by the same extra amount) actually lands.
  const pageTops: number[] = []
  {
    let cumulativeExtra = 0
    for (let i = 0; i < pageCount; i++) {
      pageTops.push(i * (pageHeightPx + PAGE_GAP_PX) + cumulativeExtra)
      cumulativeExtra += pageExtraHeights[i] ?? 0
    }
  }

  // Pages mode: every page gets its own ruler pair, positioned right above
  // and to the left of that specific page sheet — not one ruler shared
  // (and sticky) across the whole multi-page scroll, which stopped making
  // sense once there's more than one page on screen.
  const documentCanvas = pagesMode ? (
    <div className="editor-scroll" ref={scrollRef}>
      <div className="page-stack page-stack-paged" style={pageStackStyle}>
        <div className="page-backdrop">
          {Array.from({ length: pageCount }, (_, i) => (
            <div
              key={i}
              className="page-sheet"
              style={{ top: pageTops[i], width: pageWidthPx, height: pageHeightPx + (pageExtraHeights[i] ?? 0) }}
            />
          ))}
        </div>
        {Array.from({ length: pageCount }, (_, i) => {
          const pageTop = PAGE_STACK_PADDING_PX + pageTops[i]
          return (
            <div key={i}>
              <div
                className="page-ruler-h"
                style={{ top: pageTop - RULER_THICKNESS_PX - RULER_TO_PAGE_GAP_PX }}
              >
                {horizontalRuler((left) => setMargins({ left }), (right) => setMargins({ right }))}
              </div>
              <div className="page-ruler-v" style={{ top: pageTop }}>
                {verticalRuler((top) => setMargins({ top }), (bottom) => setMargins({ bottom }))}
              </div>
            </div>
          )
        })}
        <EditorContent editor={editor} className={editorContentClassName} />
        <TableSplitOverlay
          editor={editor}
          tableSplits={tableSplits}
          pageTops={pageTops}
          marginTopPx={inchesToPx(margins.top)}
          marginLeftPx={inchesToPx(margins.left)}
          marginRightPx={inchesToPx(margins.right)}
          pageWidthPx={pageWidthPx}
          activeTablePos={activeTablePos}
        />
      </div>
    </div>
  ) : (
    <div className="editor-scroll" ref={scrollRef}>
      <div className="editor-canvas">
        <div className="ruler-corner" />
        <div className="ruler-h-wrap">
          {horizontalRuler((left) => setMargins({ left }), (right) => setMargins({ right }))}
        </div>
        <div className="ruler-v-wrap">
          {verticalRuler((top) => setMargins({ top }), (bottom) => setMargins({ bottom }))}
        </div>
        <div className="page-stack page-stack-continuous" style={pageStackStyle}>
          <EditorContent editor={editor} className={editorContentClassName} />
        </div>
      </div>
    </div>
  )

  let toolbarContent: ReactElement

  if (activeTab === 'layout') {
    toolbarContent = (
      <div className="toolbar">
        <PageSetup settings={pageSettings} onChange={onPageSettingsChange} />
        {button(
          pagesMode ? '▤ Pages' : '▭ Continuous',
          pagesMode,
          () => setPagesMode((v) => !v),
          'Toggle between paginated and single continuous sheet view',
        )}
        {pagesMode && (
          <span className="toolbar-page-count">
            {pageCount} {pageCount === 1 ? 'page' : 'pages'}
          </span>
        )}
      </div>
    )
  } else if (activeTab === 'insert') {
    toolbarContent = (
      <div className="toolbar">
        {button('⤓ Page Break', false, () => editor.chain().focus().setPageBreak().run(), 'Insert a page break (Ctrl+Enter)')}
      </div>
    )
  } else if (activeTab !== 'home') {
    toolbarContent = (
      <div className="toolbar toolbar-placeholder">
        {activeTab === 'help' && (
          <button
            type="button"
            className="app-version-badge app-version-badge-button"
            onClick={() => setShowChangelog(true)}
            title="View version history"
          >
            OfficeSuite - Docs v{APP_VERSION} (build {APP_BUILD})
          </button>
        )}
        <span>{TAB_PLACEHOLDERS[activeTab]}</span>
      </div>
    )
  } else {
    toolbarContent = (
      <div className="toolbar">
        {button('↶', false, () => editor.chain().focus().undo().run(), 'Undo', !editor.can().undo())}
        {button('↷', false, () => editor.chain().focus().redo().run(), 'Redo', !editor.can().redo())}
        <span className="toolbar-sep" />
        <select
          className="toolbar-select"
          title="Font family"
          value={effectiveStyle.fontFamily}
          onChange={(e) => {
            if (e.target.value) editor.chain().focus().setFontFamily(e.target.value).run()
            else editor.chain().focus().unsetFontFamily().run()
          }}
        >
          <option value="">Font</option>
          {fontFamilies.map((font) => (
            <option key={font} value={font} style={{ fontFamily: font }}>
              {font}
            </option>
          ))}
        </select>
        <select
          className="toolbar-select toolbar-select-narrow"
          title="Font size"
          value={effectiveStyle.fontSizePt}
          onChange={(e) => {
            if (e.target.value) editor.chain().focus().setFontSize(`${e.target.value}pt`).run()
            else editor.chain().focus().unsetFontSize().run()
          }}
        >
          <option value="">Size</option>
          {FONT_SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
        <input
          type="color"
          className="toolbar-color"
          title="Text color"
          value={effectiveStyle.color}
          onChange={(e) => editor.chain().focus().setColor(e.target.value).run()}
        />
        <span className="toolbar-sep" />
        {button('B', editor.isActive('bold'), () => editor.chain().focus().toggleBold().run(), 'Bold')}
        {button('I', editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run(), 'Italic')}
        {button('U', editor.isActive('underline'), () => editor.chain().focus().toggleUnderline().run(), 'Underline')}
        {button('x²', editor.isActive('superscript'), () => editor.chain().focus().toggleSuperscript().run(), 'Superscript')}
        {button('x₂', editor.isActive('subscript'), () => editor.chain().focus().toggleSubscript().run(), 'Subscript')}
        {button('H', editor.isActive('highlight'), () => editor.chain().focus().toggleHighlight({ color: 'yellow' }).run(), 'Highlight')}
        <span className="toolbar-sep" />
        {button('H1', editor.isActive('heading', { level: 1 }), () => editor.chain().focus().toggleHeading({ level: 1 }).run(), 'Heading 1')}
        {button('H2', editor.isActive('heading', { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run(), 'Heading 2')}
        {button('H3', editor.isActive('heading', { level: 3 }), () => editor.chain().focus().toggleHeading({ level: 3 }).run(), 'Heading 3')}
        <span className="toolbar-sep" />
        {button('←', editor.isActive({ textAlign: 'left' }), () => editor.chain().focus().setTextAlign('left').run(), 'Align left')}
        {button('↔', editor.isActive({ textAlign: 'center' }), () => editor.chain().focus().setTextAlign('center').run(), 'Align center')}
        {button('→', editor.isActive({ textAlign: 'right' }), () => editor.chain().focus().setTextAlign('right').run(), 'Align right')}
        {button('≡', editor.isActive({ textAlign: 'justify' }), () => editor.chain().focus().setTextAlign('justify').run(), 'Justify')}
        <span className="toolbar-sep" />
        {button('• List', editor.isActive('bulletList'), () => editor.chain().focus().toggleBulletList().run(), 'Bullet list')}
        {button('1. List', editor.isActive('orderedList'), () => editor.chain().focus().toggleOrderedList().run(), 'Numbered list')}
        <span className="toolbar-sep" />
        {button(
          'Table',
          false,
          () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
          'Insert table',
        )}
        <span className="toolbar-sep" />
        {button(
          '¶',
          showFormattingMarks,
          () => setShowFormattingMarks((v) => !v),
          'Show formatting marks (paragraphs ¶, spaces ·, line breaks ↵)',
        )}
      </div>
    )
  }

  return (
    <div className="editor-wrapper">
      {toolbarContent}
      {documentCanvas}
      <StatusBar
        editor={editor}
        pageCount={pageCount}
        pagesMode={pagesMode}
        onTogglePagesMode={() => setPagesMode((v) => !v)}
        currentPage={currentPage}
        zoomPercent={zoomPercent}
        onZoomChange={setZoomPercent}
      />
      {showChangelog && <ChangelogModal onClose={() => setShowChangelog(false)} />}
      {contextMenu && (
        <EditorContextMenu editor={editor} x={contextMenu.x} y={contextMenu.y} onClose={() => setContextMenu(null)} />
      )}
    </div>
  )
})

Editor.displayName = 'Editor'

export default Editor
