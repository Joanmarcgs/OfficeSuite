import type { Editor as TiptapEditor } from '@tiptap/react'

export interface EffectiveTextStyle {
  fontFamily: string
  fontSizePt: string
  color: string
}

export const DEFAULT_EFFECTIVE_STYLE: EffectiveTextStyle = {
  fontFamily: '',
  fontSizePt: '',
  color: '#000000',
}

function rgbToHex(rgb: string): string {
  const match = rgb.match(/\d+(\.\d+)?/g)
  if (!match || match.length < 3) return '#000000'
  const [r, g, b] = match.map((n) => Math.round(parseFloat(n)))
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

// The toolbar's Font/Size/Color controls previously read only the explicit
// `textStyle` mark at the cursor, which is blank for the common case of
// unstyled text — this resolves the actual rendered value (inherited CSS,
// the document's base font) via getComputedStyle whenever a mark is absent,
// so the controls always show what's really there instead of going blank.
//
// Must be called from outside React's render phase (e.g. an effect reacting
// to the editor's own transaction/selection events) — `editor.view.domAtPos`
// can return a node that's mid-detach during a React render pass, and
// getComputedStyle on a disconnected node silently returns empty strings.
export function getEffectiveTextStyle(editor: TiptapEditor): EffectiveTextStyle {
  const attrs = editor.getAttributes('textStyle') as {
    fontFamily?: string
    fontSize?: string
    color?: string
  }

  let domEl: Element | null = null
  let domResolved = false
  const resolveDom = (): Element | null => {
    if (domResolved) return domEl
    domResolved = true
    const { node } = editor.view.domAtPos(editor.state.selection.from)
    const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
    domEl = el && el.isConnected ? el : null
    return domEl
  }

  let fontFamily = attrs.fontFamily ?? ''
  if (!fontFamily) {
    const el = resolveDom()
    if (el) fontFamily = getComputedStyle(el).fontFamily.replace(/["']/g, '').split(',')[0]?.trim() ?? ''
  }

  let fontSizePt = attrs.fontSize?.replace('pt', '') ?? ''
  if (!fontSizePt) {
    const el = resolveDom()
    if (el) {
      const px = parseFloat(getComputedStyle(el).fontSize)
      if (!Number.isNaN(px)) fontSizePt = String(Math.round(px * 0.75))
    }
  }

  let color = attrs.color ?? ''
  if (!color) {
    const el = resolveDom()
    if (el) color = rgbToHex(getComputedStyle(el).color)
  }

  return { fontFamily, fontSizePt, color: color || '#000000' }
}
