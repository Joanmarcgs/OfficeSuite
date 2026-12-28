export interface ChangelogEntry {
  build: number
  /** Set only on the entry that introduces this Version — null means this
   *  build shipped a fix/small change under the same Version as the entry
   *  above it. Lets the changelog show "Version 1.8" once, with every
   *  build underneath it, instead of a new version number for every patch. */
  version: string | null
  /** ISO date (YYYY-MM-DD) the build shipped, or null when it predates
   *  changelog tracking and the real date isn't recoverable — shown as
   *  "date not recorded" rather than guessed, since this app has no git
   *  history to source it from. */
  date: string | null
  changes: string[]
}

// Earliest entries (pre-build-9ish) are reconstructed from memory of what
// shipped in each round, not a contemporaneous log — hence no date. Add a
// new entry at the top on every shipped change: bump `build` always, and
// set `version` only when the change is a real new feature or a major bug
// fix (see version.ts) — small fixes/patches just get a new build number
// under the current version.
export const CHANGELOG: ChangelogEntry[] = [
  {
    build: 34,
    version: null,
    date: '2026-12-28',
    changes: [
      'Start screen: templates (letter, résumé, report, meeting notes), search and pinning in the recent files, drop a file on it to open it, and a link to Sheets. The start screen is titled "Docs - OfficeSuite".',
    ],
  },
  {
    build: 33,
    version: '1.10',
    date: '2026-12-28',
    changes: [
      'New start screen: the first window of the app is now a start screen with New document, Open file and a list of recent files. Each document opens in a window of its own.',
      'Double-clicking a .docx/.pdf while the app is closed opens the start screen first and the file in a second window (some browsers may ask you to click Open on the start screen).',
      'Every window now keeps its own autosaved draft, so several documents can be open at once without overwriting each other.',
    ],
  },
  {
    build: 32,
    version: null,
    date: '2026-12-28',
    changes: [
      'The app is now called "Docs" (installed app name, window and tab titles). In an installed app window the title reads "Docs - <file name>" — Edge composes the window title as "<app name> - <page title>", so the page title there is just the file name; browser tabs show "<file name> - Docs".',
      'When a new version of the app is published, a banner now offers to update (Update / Later) instead of switching silently; installed apps check for updates every hour.',
      'Reloading (F5) or relaunching now brings back the document you had open, with its name and file link. If that file was changed outside the app in the meantime, you are asked which version to keep.',
      'File autosave now waits 1 second after you stop typing, and never more than 5 seconds while you keep typing.',
    ],
  },
  {
    build: 31,
    version: '1.9',
    date: '2026-12-27',
    changes: [
      'Autosave: every change is now kept automatically. A draft is stored in this browser within a fraction of a second of each edit (and restored the next time you open the app if you closed it without saving), and when the document is linked to a .docx file the file itself is rewritten a couple of seconds after you stop typing.',
      'The window/taskbar title now reads "document.docx - Documents - OfficeSuite" (file name with its extension, then the app, then the suite), and the installed app is named "Documents - OfficeSuite".',
    ],
  },
  {
    build: 30,
    version: null,
    date: '2026-09-14',
    changes: [
      'Fixed the installed app\'s window/taskbar title showing a redundant, inconsistently-hyphenated mess (e.g. "OfficeSuite - Documents filename.docx OfficeSuite Documents") — the page title\'s app-name suffix now matches the install manifest\'s name exactly ("filename.docx - OfficeSuite - Documents"), which stops the OS from appending its own second copy.',
    ],
  },
  {
    build: 29,
    version: null,
    date: '2026-08-20',
    changes: [
      'The window/tab title now shows the open file\'s name (e.g. "Report - OfficeSuite Documents") instead of always just "OfficeSuite - Documents" — makes multiple open windows distinguishable in the taskbar/alt-tab once installed as an app.',
    ],
  },
  {
    build: 28,
    version: null,
    date: '2026-08-19',
    changes: [
      'Moved the deployed URL path from /OfficeSuite-Documents/ to /OfficeSuite/Documents/ — OfficeSuite is the umbrella brand, so its apps (this one, and Sheets later) will live as subpaths under it rather than each getting a separate top-level path.',
    ],
  },
  {
    build: 27,
    version: null,
    date: '2026-08-19',
    changes: [
      'Finished the rename to "OfficeSuite - Documents": the internal package name and the deployed URL path now match the new branding too (previously only the visible title/badge had changed).',
    ],
  },
  {
    build: 26,
    version: null,
    date: '2026-08-19',
    changes: [
      'Renamed the app from "OfficeSuite" to "OfficeSuite - Documents" (title bar, PWA install name, and the version badge on the Help tab) — OfficeSuite is the umbrella brand for a family of apps; this one is specifically the documents/docx editor, with a separate Sheets app in development alongside it.',
    ],
  },
  {
    build: 25,
    version: null,
    date: '2026-08-19',
    changes: [
      'Fixed images not loading from some .docx files (seen from a Teams/SharePoint-produced document): those files reference their images with a package-root-absolute path (e.g. "/media/image4.png") rather than the usual path relative to the word/ folder, and the image loader was unconditionally treating every image path as word-relative — so it always looked in the wrong place and silently skipped every image. Both path styles are now resolved correctly.',
    ],
  },
  {
    build: 24,
    version: null,
    date: '2026-08-18',
    changes: [
      'Fixed the previous scroll-to-cursor fix itself being unreliable with formatting marks hidden: it waited a fixed two animation frames for pagination to finish repositioning the new page before scrolling, which happened to be enough time most of the time with marks visible but not reliably otherwise. It now waits for pagination to actually confirm it has finished (rather than guessing how long that takes) before scrolling, so this no longer depends on formatting-marks state, document size, or timing luck.',
    ],
  },
  {
    build: 23,
    version: null,
    date: '2026-08-18',
    changes: [
      'Fixed the view not actually scrolling to the cursor after inserting a manual page break — the previous fix landed the cursor in the right place, but the scroll itself fired before pagination had inserted the spacer that pushes the new page into position, so it measured against a layout that was about to change and often missed. The view now waits for that layout to settle before scrolling, and scrolls with a comfortable margin instead of stopping the instant the cursor is technically on screen.',
    ],
  },
  {
    build: 22,
    version: null,
    date: '2026-08-18',
    changes: [
      'Fixed manual page breaks (Ctrl+Enter): the cursor sometimes stayed in place after inserting one, and typing right after would delete the break instead of continuing on the new page. The break itself was landing correctly, but afterward ProseMirror was left selecting the break node itself rather than placing a text cursor after it — so typing replaced the selected break instead of adding text. The cursor (and the view) now always lands in real text right after the break, on the new page, exactly like Word.',
    ],
  },
  {
    build: 21,
    version: null,
    date: '2026-08-18',
    changes: [
      'Fixed the remaining pixel-rounding drift in pagination: height measurements used offsetHeight, which rounds every single block to a whole pixel — over a long document with hundreds of paragraphs those roundings accumulated into a few px of visible drift, worst right after manual page breaks (this was the residual cause behind the formatting-marks-shifts-content bug after last build\'s bigger table fix). Measurements now read the real fractional height instead, so nothing gets lost to rounding. Since this reads a value that scales with the page zoom level, the zoom percentage is now tracked alongside the page geometry and pagination is correctly recomputed whenever zoom changes — verified page count and layout stay correct at 100%, 150%, and 200% zoom.',
    ],
  },
  {
    build: 20,
    version: null,
    date: '2026-08-18',
    changes: [
      'Fixed a real pagination-drift bug on documents with split tables: the row-splitting math summed each row\'s own height individually, but border-collapse merges each pair of adjacent rows\' shared border into one — so the row-by-row sum quietly drifted from the table\'s true height, compounding with every split table in the document. This was the actual cause of content (e.g. a heading) landing inside a page\'s bottom margin instead of starting the next page.',
    ],
  },
  {
    build: 19,
    version: null,
    date: '2026-08-18',
    changes: ['Split "version" and "build": Version now only moves for real features or major fixes, so this changelog stops getting a new version number for every small patch.'],
  },
  {
    build: 18,
    version: null,
    date: '2026-08-18',
    changes: [
      'Fixed the remaining formatting-marks pagination bug: the manual page-break marker ("——— Page Break ———") used a margin to space itself from surrounding text when visible, which — like an earlier table-margin bug — was invisible to pagination\'s own height measurement. Every manual page break in a document was quietly throwing off everything after it, compounding with each one, whenever formatting marks were on.',
    ],
  },
  {
    build: 17,
    version: null,
    date: '2026-08-18',
    changes: [
      'File menu now just says "Open…" instead of spelling out both formats.',
      'Fixed a bug where turning on "Show formatting marks" could shift the whole document\'s line wrapping and page breaks — the ¶/↵ marks now render without taking up any layout space, and toggling them properly re-measures pagination instead of leaving it stale.',
    ],
  },
  {
    build: 16,
    version: null,
    date: '2026-08-18',
    changes: [
      'File > Open now accepts .docx and .pdf together — opens straight into the right mode, no separate "Open PDF" button needed.',
      'Added a "Convert to editable" button to the PDF Tools toolbar (top right) — not implemented yet, shows a placeholder message for now.',
    ],
  },
  {
    build: 15,
    version: '1.8',
    date: '2026-08-18',
    changes: [
      'Added a "PDF Tools" ribbon tab that only appears while a PDF is open — the annotation toolbar now lives there instead of always showing; the other tabs (Home, Insert, Layout…) still open to show what they normally look like, just visibly inactive, since they only apply to Word documents.',
      'App chrome (ribbon, toolbars, status bar, rulers, menus) is no longer selectable like a web page — the actual document text (and PDF text annotations) still is.',
      'Replaced the browser\'s right-click menu inside the document with a custom one (Cut, Copy, Paste, Bold, Italic, Underline, Select All); the default menu no longer appears anywhere else in the app either.',
      'The browser tab icon now uses the app\'s real icon instead of a placeholder.',
    ],
  },
  {
    build: 14,
    version: '1.7',
    date: '2026-08-18',
    changes: [
      'Large tables now visually split across pages at the correct boundary instead of making one page taller — a read-only preview when you’re not editing it, switching back to one continuous editable table the moment you click into it.',
    ],
  },
  {
    build: 13,
    version: '1.6',
    date: '2026-08-18',
    changes: ['Added this version history — click the version badge on the Help tab to see it.'],
  },
  {
    build: 12,
    version: null,
    date: '2026-08-18',
    changes: [
      'Fixed tables/images taller than one page spilling past it into the next page’s space — that page now grows to fit the content instead.',
      'Fixed empty paragraphs silently measuring as zero height, which under-counted pagination on any page packed edge-to-edge.',
      'Fixed table margins invisibly escaping their wrapper element, which also under-counted pagination for any page containing a table.',
    ],
  },
  {
    build: 11,
    version: null,
    date: '2026-08-18',
    changes: [
      'Wired the red PDF-specific icon into the installed app’s file association (Windows/Chromium support for this is inconsistent — the blue app icon remains the fallback everywhere else).',
    ],
  },
  {
    build: 10,
    version: null,
    date: '2026-08-18',
    changes: ['Generated a red (Acrobat-style) variant of the app icon for PDF files.'],
  },
  {
    build: 9,
    version: '1.5',
    date: '2026-08-18',
    changes: [
      'Installing the app now registers it as a Windows file handler for .pdf files too, not just .docx — opens straight into the PDF viewer.',
    ],
  },
  {
    build: 8,
    version: null,
    date: '2026-08-18',
    changes: [
      'Fixed PDF text-annotation boxes clipping the top of typed text.',
      'Editing an existing text annotation no longer needs a double-click — click once to select, click again to start typing.',
    ],
  },
  {
    build: 7,
    version: null,
    date: null,
    changes: [
      'Fixed the delete (×) button on PDF annotations not responding to clicks.',
      'Toolbar style controls (color, border, fill) now edit the selected annotation, not just new ones.',
      'Clicking empty space on a PDF page now deselects the current annotation.',
    ],
  },
  {
    build: 6,
    version: '1.4',
    date: null,
    changes: [
      'Added PDF annotation: text boxes (bordered or borderless) and shapes (rectangle/ellipse, fill and/or border), saved as a new PDF copy that leaves the original untouched.',
    ],
  },
  {
    build: 5,
    version: '1.3',
    date: null,
    changes: [
      'Added "Save as PDF" export from the docx editor (real selectable text, not a rasterized image).',
      'Added a read-only PDF viewer ("Open PDF (view)").',
    ],
  },
  {
    build: 4,
    version: '1.2',
    date: null,
    changes: [
      'Added Undo/Redo toolbar buttons.',
      'Font/Size/Color controls now reflect the actual formatting at the cursor, including inherited defaults, not just explicit marks.',
      'Added a bottom status bar: page tracker, live word count, detected language, Pages/Continuous toggle, and zoom.',
    ],
  },
  {
    build: 3,
    version: '1.1',
    date: null,
    changes: [
      'Added a manual page break (Ctrl+Enter).',
      'Bullet/numbered lists can now split across pages instead of jumping whole to the next one.',
      'Moved Page Setup and the Pages/Continuous toggle to the Layout tab; added a Page Break button to Insert.',
    ],
  },
  {
    build: 2,
    version: null,
    date: null,
    changes: ['Fixed the core live-pagination bug (page breaks landing at the wrong document position).'],
  },
  {
    build: 1,
    version: '1.0',
    date: null,
    changes: [
      'Initial release: open/edit/save .docx files, installable offline PWA, rich formatting (fonts, size, color, alignment), page layout with rulers and live pagination.',
    ],
  },
]
