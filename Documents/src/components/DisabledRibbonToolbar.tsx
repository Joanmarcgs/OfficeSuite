import type { RibbonTabId } from './Ribbon'
import { APP_VERSION, APP_BUILD } from '../lib/version'

interface DisabledRibbonToolbarProps {
  tab: RibbonTabId
  onShowChangelog: () => void
}

const PLACEHOLDER_TEXT: Partial<Record<RibbonTabId, string>> = {
  references: 'References tools apply to Word documents — not available while viewing a PDF.',
  review: 'Review tools apply to Word documents — not available while viewing a PDF.',
  view: 'View tools apply to Word documents — not available while viewing a PDF.',
}

/**
 * A non-functional stand-in for each docx-editing ribbon tab's toolbar,
 * shown while a PDF is open and a tab other than "PDF Tools" is active — so
 * clicking Home/Insert/Layout/etc. still shows what that tab normally
 * looks like, just visibly inactive, rather than an empty gap or (worse)
 * silently doing nothing. The real, functional versions of these controls
 * live in Editor.tsx; this mirrors their layout only, deliberately not
 * sharing implementation since these buttons can never do anything here.
 */
export default function DisabledRibbonToolbar({ tab, onShowChangelog }: DisabledRibbonToolbarProps) {
  const btn = (label: string, title: string) => (
    <button type="button" className="toolbar-btn" disabled title={title}>
      {label}
    </button>
  )
  const sep = <span className="toolbar-sep" />

  if (tab === 'home') {
    return (
      <div className="toolbar toolbar-placeholder-disabled">
        {btn('↶', 'Undo')}
        {btn('↷', 'Redo')}
        <select className="toolbar-select" disabled>
          <option>Font</option>
        </select>
        <select className="toolbar-select toolbar-select-narrow" disabled>
          <option>Size</option>
        </select>
        <input type="color" className="toolbar-color" disabled title="Text color" />
        {sep}
        {btn('B', 'Bold')}
        {btn('I', 'Italic')}
        {btn('U', 'Underline')}
        {btn('x²', 'Superscript')}
        {btn('x₂', 'Subscript')}
        {btn('H', 'Highlight')}
        {sep}
        {btn('H1', 'Heading 1')}
        {btn('H2', 'Heading 2')}
        {btn('H3', 'Heading 3')}
        {sep}
        {btn('←', 'Align left')}
        {btn('↔', 'Align center')}
        {btn('→', 'Align right')}
        {btn('≡', 'Justify')}
        {sep}
        {btn('• List', 'Bullet list')}
        {btn('1. List', 'Numbered list')}
        {btn('Table', 'Insert table')}
      </div>
    )
  }

  if (tab === 'insert') {
    return (
      <div className="toolbar toolbar-placeholder-disabled">
        {btn('⤓ Page Break', 'Insert a page break')}
      </div>
    )
  }

  if (tab === 'layout') {
    return (
      <div className="toolbar toolbar-placeholder-disabled">
        {btn('Page ⚙', 'Page setup')}
        {btn('▤ Pages', 'Toggle between paginated and single continuous sheet view')}
      </div>
    )
  }

  if (tab === 'help') {
    return (
      <div className="toolbar toolbar-placeholder">
        <button type="button" className="app-version-badge app-version-badge-button" onClick={onShowChangelog} title="View version history">
          OfficeSuite - Docs v{APP_VERSION} (build {APP_BUILD})
        </button>
        <span>Viewing a PDF (read-only) — annotation tools are under PDF Tools.</span>
      </div>
    )
  }

  return (
    <div className="toolbar toolbar-placeholder">
      <span>{PLACEHOLDER_TEXT[tab]}</span>
    </div>
  )
}
