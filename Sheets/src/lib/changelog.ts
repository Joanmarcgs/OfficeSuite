export interface ChangelogEntry {
  build: number
  /** Set only on the entry that introduces this Version — null means this
   *  build shipped a fix/small change under the same Version as the entry
   *  above it. Lets the changelog show "Version 0.1" once, with every
   *  build underneath it, instead of a new version number for every patch. */
  version: string | null
  /** ISO date (YYYY-MM-DD) the build shipped. */
  date: string | null
  changes: string[]
}

// Add a new entry at the top on every shipped change: bump `build` always,
// and set `version` only when the change is a real new feature or a major
// bug fix (see version.ts) — small fixes/patches just get a new build
// number under the current version.
export const CHANGELOG: ChangelogEntry[] = [
  {
    build: 13,
    version: '0.9',
    date: '2026-12-28',
    changes: [
      'New start screen: the first window of the app is now a start screen with New workbook, Open file, search/pin on the recent files, drag-and-drop and a link to Docs. Each workbook opens in a window of its own, titled "Sheets - OfficeSuite" on the start screen.',
      'Double-clicking a .xlsx/.csv/.tsv while the app is closed opens the start screen first and the file in a second window (some browsers may ask you to click Open on the start screen).',
      'Every window now keeps its own autosaved draft, so several workbooks can be open at once without overwriting each other.',
    ],
  },
  {
    build: 12,
    version: null,
    date: '2026-12-28',
    changes: [
      'The app is now called "Sheets" (installed app name, window and tab titles). In an installed app window the title reads "Sheets - <file name>" — Edge composes the window title as "<app name> - <page title>", so the page title there is just the file name; browser tabs show "<file name> - Sheets".',
      'When a new version of the app is published, a banner now offers to update (Update / Later) instead of switching silently; installed apps check for updates every hour.',
      'Reloading (F5) or relaunching now brings back the workbook you had open, with its name and file link. If that file was changed outside the app in the meantime, you are asked which version to keep.',
      'File autosave now waits 1 second after you stop editing, and never more than 5 seconds while you keep editing.',
    ],
  },
  {
    build: 11,
    version: '0.8',
    date: '2026-12-27',
    changes: [
      'Autosave: every change is now kept automatically. A draft is stored in this browser within a fraction of a second of each edit (and restored the next time you open the app if you closed it without saving), and when the workbook is linked to an .xlsx file the file itself is rewritten a couple of seconds after you stop editing. CSV/TSV files are never overwritten — they only get the in-browser draft.',
      'The window/taskbar title now reads "budget.xlsx - Sheets - OfficeSuite" (file name with its extension, then the app, then the suite), and the installed app is named "Sheets - OfficeSuite".',
    ],
  },
  {
    build: 10,
    version: null,
    date: '2026-09-14',
    changes: [
      'Fixed the installed app\'s window/taskbar title showing a redundant, inconsistently-hyphenated mess (e.g. "OfficeSuite - Sheets filename.xlsx OfficeSuite Sheets") — the page title\'s app-name suffix now matches the install manifest\'s name exactly ("filename.xlsx - OfficeSuite - Sheets"), which stops the OS from appending its own second copy.',
    ],
  },
  {
    build: 9,
    version: '0.7',
    date: '2026-09-14',
    changes: [
      'Much closer visual match to real Excel/Excel Online for dense, form-style workbooks: unwrapped text now visually overflows into empty neighboring cells instead of being hard-clipped at its own (often very narrow) column width — this is how Excel itself renders labels in cells narrower than their text.',
      'Gridlines now respect the workbook\'s own "Show Gridlines" setting instead of always being drawn — a lot of designed/form-style sheets turn these off deliberately for a cleaner look, and Excel-drawn cell borders still render regardless.',
    ],
  },
  {
    build: 8,
    version: null,
    date: '2026-08-20',
    changes: [
      'The window/tab title now shows the open file\'s name (e.g. "Budget - OfficeSuite Sheets") instead of always just "OfficeSuite - Sheets" — makes multiple open windows distinguishable in the taskbar/alt-tab once installed as an app.',
    ],
  },
  {
    build: 7,
    version: '0.6',
    date: '2026-08-20',
    changes: [
      'Embedded images (logos, icons, etc.) now import, render, and export correctly — previously silently dropped. Position and size are computed from the image\'s actual cell anchor, so they stay correctly placed even after resizing the columns/rows they\'re anchored near.',
      'Columns and rows can now be resized by dragging the edge of their header — a live guide line follows the drag, and the new size is applied on release.',
      'Fixed a real performance bug found while testing this: reading column widths touched exceljs\'s full 16,384-column range unnecessarily, which could take tens of seconds on some real-world workbooks. Bounded to only the columns that actually have data.',
    ],
  },
  {
    build: 6,
    version: '0.5',
    date: '2026-08-20',
    changes: [
      'Much better .xlsx compatibility with real-world workbooks: merged cells now actually merge visually (previously ignored), custom column widths and row heights are read from the file and rendered (previously every column/row used the same fixed size), and cell borders, font family, font size, underline, strikethrough, and vertical alignment now all import, render, and export correctly. All of this round-trips on Save.',
      'Fixed date cells importing as a full ISO timestamp string (e.g. "2026-08-20T00:00:00.000Z") — they now show as a readable date (and time, only if the cell actually has one).',
      'Fixed a bug where reading a workbook\'s column widths could pick up thousands of phantom columns beyond the sheet\'s actual content, some real-world workbooks declare a default width for the entire 16,384-column range.',
      'Known gaps, not yet supported: embedded images, data validation (dropdown lists), conditional formatting, and cell comments — these are silently ignored on import rather than causing an error, but are not preserved.',
    ],
  },
  {
    build: 5,
    version: '0.4',
    date: '2026-08-20',
    changes: [
      'Fixed the formula bar being unusable for typing/selecting text — clicking into it started editing correctly, but a focus-management bug immediately yanked keyboard focus back to the grid cell underneath, so the formula bar never actually had a cursor.',
      'Fixed typing a second character into a freshly-started cell edit deleting the first — the cell\'s input was selecting all of its (one-character) content instead of placing the cursor after it, so the next keystroke replaced the selection instead of appending.',
      'Replaced the browser\'s default right-click menu with a custom one (Cut, Copy, Paste, Clear contents, Insert/Delete row, Insert/Delete column) — matching the Documents app\'s custom editor context menu. Copy/Cut/Paste also work via Ctrl+C/X/V and round-trip through the system clipboard as tab-separated text.',
    ],
  },
  {
    build: 4,
    version: '0.3',
    date: '2026-08-20',
    changes: [
      'Fixed CSV/TSV files encoded as UTF-16 (e.g. files produced by PowerShell\'s Export-Csv/Out-File, like Windows Autopilot hardware-hash exports) showing garbled "?" characters instead of the real text — the file\'s byte-order-mark is now sniffed to decode UTF-16LE/BE and UTF-8 correctly instead of always assuming UTF-8.',
      'Opening a .csv/.tsv now defaults to a raw view — one unsplit line per row in column A — instead of guessing a delimiter. A new "CSV Tools" tab (shown only while the open file came from .csv/.tsv, matching how "PDF Tools" only shows for an open PDF in the Documents app) lets you re-split by comma, tab, semicolon, or a custom character, re-parsed fresh from the original file each time.',
    ],
  },
  {
    build: 3,
    version: null,
    date: '2026-08-20',
    changes: [
      'Added .tsv (tab-separated) support to File > Open, alongside .xlsx and .csv.',
      'Fixed the Open file picker defaulting to only .xlsx with CSV tucked away in a format dropdown — it now shows .xlsx, .csv, and .tsv together in one filter by default, matching how the Documents app lists .docx and .pdf together.',
    ],
  },
  {
    build: 2,
    version: '0.2',
    date: '2026-08-20',
    changes: [
      'Added .csv support to File > Open — opens straight into the grid, same as .xlsx. Saving a workbook opened from .csv always prompts for a new .xlsx filename (Save As) rather than overwriting the original .csv with binary xlsx content.',
    ],
  },
  {
    build: 1,
    version: '0.1',
    date: '2026-08-19',
    changes: [
      'Initial release: create/open/edit/save .xlsx workbooks, installable offline PWA. Editable grid with multiple sheets, cell formatting (bold/italic/alignment/number format/fill/font color), and a formula engine (arithmetic, cell/range references, SUM/AVERAGE/COUNT/COUNTA/MIN/MAX/IF/ROUND/ABS/CONCATENATE/AND/OR/NOT) with live recalculation and circular-reference detection.',
    ],
  },
]
