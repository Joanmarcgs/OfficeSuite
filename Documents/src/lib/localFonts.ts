// Local Font Access API — Chromium desktop only (not Android, not Firefox/Safari).
// See: https://developer.mozilla.org/en-US/docs/Web/API/Window/queryLocalFonts
interface FontData {
  family: string
}

declare global {
  interface Window {
    queryLocalFonts?: () => Promise<FontData[]>
  }
}

export const FALLBACK_FONTS = [
  'Arial',
  'Calibri',
  'Cambria',
  'Comic Sans MS',
  'Courier New',
  'Georgia',
  'Segoe UI',
  'Times New Roman',
  'Verdana',
]

export function supportsLocalFontAccess(): boolean {
  return typeof window !== 'undefined' && 'queryLocalFonts' in window
}

export async function queryLocalFontFamilies(): Promise<string[]> {
  if (!supportsLocalFontAccess()) return FALLBACK_FONTS
  try {
    const fonts = await window.queryLocalFonts!()
    const families = Array.from(new Set(fonts.map((f) => f.family))).sort((a, b) => a.localeCompare(b))
    return families.length ? families : FALLBACK_FONTS
  } catch {
    // Permission denied or the user dismissed the prompt.
    return FALLBACK_FONTS
  }
}
