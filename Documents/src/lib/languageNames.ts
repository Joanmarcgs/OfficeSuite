// Display names for the ISO 639-3 codes franc-min is most likely to return
// for real-world documents. Anything outside this list falls back to the
// raw code in the status bar rather than crashing or showing nothing.
export const LANGUAGE_NAMES: Record<string, string> = {
  eng: 'English',
  spa: 'Spanish',
  fra: 'French',
  deu: 'German',
  ita: 'Italian',
  por: 'Portuguese',
  cat: 'Catalan',
  nld: 'Dutch',
  rus: 'Russian',
  jpn: 'Japanese',
  cmn: 'Chinese',
  zho: 'Chinese',
  kor: 'Korean',
  ara: 'Arabic',
  hin: 'Hindi',
  pol: 'Polish',
  swe: 'Swedish',
  nor: 'Norwegian',
  dan: 'Danish',
  fin: 'Finnish',
  ell: 'Greek',
  tur: 'Turkish',
  ces: 'Czech',
  ron: 'Romanian',
  hun: 'Hungarian',
  ukr: 'Ukrainian',
  heb: 'Hebrew',
  vie: 'Vietnamese',
  ind: 'Indonesian',
  tha: 'Thai',
}

export function languageDisplayName(code: string): string {
  if (code === 'und') return '—'
  return LANGUAGE_NAMES[code] ?? code
}
