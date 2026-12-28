# Project Context — Save Web as PDF

> Primary source of truth for project context across AI tools and development sessions.
>
> Last reviewed: 2026-12-28. Version 0.6.1 is a test build. The latest published version is 0.6.0 (GitHub and Chrome Web Store). Section 12 has the current state; [HANDOFF_LOG.md](HANDOFF_LOG.md) keeps the dated history, whose entries describe their own time.

## 1. Project Overview

Save Web as PDF is a local-first Chrome extension for saving the current webpage as a searchable, selectable-text PDF. It prepares dynamic pages for printing, supports optional element removal before export, and opens the generated document in an extension preview before download.

- Primary users: desktop Google Chrome users who want a clean archival PDF of a webpage.
- Product goals: remain free and open source under MIT, preserve readable page content, avoid screenshot-only output, require no backend or account, and work without Node.js or build tools on the end user's computer.
- Current maturity: published on GitHub and in the Chrome Web Store (latest version 0.6.0). GitHub Releases and store submissions are made by the maintainer.
- Repository: `https://github.com/zhu-mingjie/save-web-as-pdf`
- Default branch: `main`

## 2. Tech Stack

| Area | Technology |
| --- | --- |
| Extension platform | Chrome Extension Manifest V3, minimum Chrome 120; 0.5.3 legacy/API adapter tested in actual Chrome 120 on macOS |
| Runtime language | TypeScript compiled to browser-native ES modules (ES2022) |
| Browser APIs | Chrome extensions APIs, Chrome DevTools Protocol, DOM/Web APIs, IndexedDB |
| UI | Plain HTML and CSS; no UI framework |
| Build tooling | Node.js 22.13+, npm, TypeScript, esbuild |
| Tests/checks | TypeScript typecheck; Node-based filename, export-planning, localization, settings and popup checks; four suites in real Chrome (page layout, captured range, last page and popup, installed extension); release-package checks. GitHub Actions runs all of them |
| Backend/database/auth | None. PDF data is temporarily stored in local IndexedDB; operation state uses `chrome.storage.session`; language/header/footer preferences use `chrome.storage.local` |
| Runtime third-party dependencies | Locally bundled `pdfjs-dist` 6.3.289 (Apache-2.0) and `pdf-lib` 1.17.1 (MIT); development dependencies are `@types/chrome`, `esbuild`, and `typescript` |

Node.js, npm, TypeScript, and esbuild are development/build tools only. A built `dist/` directory or release ZIP must install and run directly in Chrome on a clean Windows or macOS computer without those tools.

## 3. Repository Structure

```text
.
├── manifest.json                 # MV3 manifest and permission declarations
├── src/
│   ├── background/               # Service worker, debugger session, PDF generation, frames in print
│   ├── page/                     # Page preparation: page-preparer.ts orchestrates capture-plan, scroller,
│   │                             #   page-scroll, reveal, feed-capture, late-items, breakpoints, viewport-units, horizontal-overflow,
│   │                             #   color-scheme, content-bounds, page-roots, decorations and preparation-support;
│   │                             #   foreign-frames.ts takes frames of other extensions out for the export;
│   │                             #   page-state.ts records every change for restoration
│   ├── editor/                   # Interactive element-removal mode and history
│   ├── popup/                    # Toolbar popup UI and operation controls
│   ├── preview/                  # Local PDF preview and final download
│   └── shared/                   # Messages, types, capture rules, filename/i18n/storage helpers
├── _locales/                     # Chrome i18n catalogs for 52 locales (list in src/shared/locales.ts)
├── icons/                        # Shared icons and separate toolbar PNGs
├── scripts/                      # Build, test, package, and release verification scripts
├── assets/ and store-assets/     # Bundled font and license texts; Chrome Web Store images
├── README.md                     # Concise user overview
├── DEVELOPMENT.md                # Development installation, build and targeted checks
├── CHROMEWEBSTORE.md             # Store listing, permissions, privacy, and readiness notes
├── PRE_RELEASE_TEST_PLAN.md      # Manual cross-platform and website acceptance plan
├── RELEASING.md                  # Packaging, source backup and publication rules
├── LICENSE                       # MIT license
├── PROJECT_CONTEXT.md            # Primary cross-AI project context
├── HANDOFF_LOG.md                # Dated history of development sessions
├── AGENTS.md                     # Repository-wide agent instructions
└── CLAUDE.md                     # Claude-specific entry point
```

Generated or local-only directories include `node_modules/`, `dist/`, `release/`, `.pnpm-store/`, and `.agents/`. They are not source of truth and should not be committed.

## 4. Architecture

### Save flow

1. The popup sends a typed runtime message for the active-tab operation.
2. The MV3 service worker validates the sender, maintains per-tab operation state in `chrome.storage.session`, attaches the debugger to the tab, emulates focus so that a tab in the background keeps painting frames, and injects the required page code. If Chrome refuses the tab because another extension has a frame in the page, the page agent takes such frames out first and puts them back at the end.
3. The page agent/preparer goes to the top of the page and scrolls through it, or through its main pane when the window itself hardly scrolls, so that lazy content loads (feeds stop at an explicit range). Meanwhile it records list items that the page drops and the look of content that is revealed on scroll. Back at the top, it rebuilds dropped lists, loads images that the page's own script did not reach, freezes lengths in viewport units, unfolds the pane, keeps revealed content visible and waits for a stable layout. It returns the measured document size plus the captured range (`exportHeight`: the DOM-measured end of painted content when more than one viewport of blank follows it).
4. The background keeps the media that the page sees on screen, prepares the frames in the page for print (section 5) and calls `Page.printToPDF` through the same debugger session with the captured range split into the fewest equal-height pages (at most 200 inches each), receiving the PDF through a protocol stream. If a single-page print comes out longer than the screen layout, the page is laid out once with a taller viewport, lengths that moved are pinned to their screen values (`PIN_VIEWPORT_SIZES`), and it is printed again; a print that still needs more room gets a longer sheet. A sheet is cut (`pageRanges`) only where the pages after it draw nothing of their own; otherwise all pages are kept.
5. The PDF generator rechecks prepared/current dimensions using the identical injected DOM helper (CDP content dimensions separately size the paper), validates the resulting page count and restores page state and the debugger connection even on failure or cancellation.
6. The completed PDF and safe filename are written to IndexedDB, and an extension preview tab is opened.
7. The preview consumes the one-time local record. Records marked `optimizeLastPage: false` (every page already ends at the captured range, the normal case since 0.5.9) are shown unchanged. Otherwise, for multi-page PDFs within the resource budget, local PDF.js rendering finds the last page's painted, image, and annotation boundary. If the boundary and page boxes are safe, pdf-lib raises only the last page's lower page-box edge, retaining about 4 mm bottom padding.
8. The rewritten PDF must preserve page count, every earlier page box, final-page text and annotations, expected dimensions, the PDF envelope, and the white-composited rendered top region. Any ambiguity, timeout, limit, parse/write error, or validation mismatch keeps the original valid PDF.
9. The preview embeds the selected original or verified optimized PDF. Download PDF opens the browser's native save dialog (`showSaveFilePicker`) with the sanitized current filename and writes that same PDF blob. Only if that dialog is unavailable does it fall back to `chrome.downloads.download({ saveAs: true })` with the same object URL and filename; a canceled dialog saves nothing and does not fall back.

### Editing flow

The popup can enter an injected editor mode. The user selects page elements to remove (including frames and elements in open shadow trees) and can undo, redo, restore, cancel, or continue to save. Each removal is an inline `display: none !important` whose previous value is kept, so cleanup can restore the original page. The editor closes only after a successful export: when an export fails or is canceled (button or Escape), it comes back with every removal still applied.

### Popup and running exports

An export belongs to its tab, not to the popup, and continues when the popup closes. A reopened popup asks the service worker (`EXPORT_STATUS`), shows the running export with its Cancel button, and follows `chrome.storage.session` until it ends. A failure is kept in session storage until a popup has shown it; without an open popup the toolbar icon gets a `!` badge. The worker keeps the IDs of the exports it is running in memory only to recognize stored sessions that a stopped worker left behind.

### Capture modes

- `full-page`: general webpage preparation and export.
- `zhihu-answer`: keeps the full question-header context and the target answer while suppressing unrelated page branches and fixed UI.
- `loaded-snapshot`: preserves content already loaded in feed/infinite-scroll pages instead of forcing unbounded scrolling. A page counts as a feed once it appends items at its end or drops items it had shown; images and sections that grow in place do not make it one. From where the feed begins, scrolling stops at the growth boundary (max(2 viewports, 25%) beyond the height at that time; not for a finite virtualized list that only grows while it measures its rows), at the feed range (30 viewports or 12 s), or after 5 scroll steps without new items that have text or media. Each step scrolls by 85% of the view, because a list may render no more than what is in it, and waits for a painted frame (up to 1 s), because a page learns that it was scrolled only then.
- Other pages are scrolled through completely, up to 500,000 px in height and 14 s of scrolling. A page that takes longer is still exported in full; only lazy content further down may be missing. A higher page is refused before any scrolling.
- Feed segments (`src/page/feed-capture.ts`): while scrolling, items of repeated-child containers near the viewport are copied with their place in the scrolled content. A container that removed, reused or emptied at least three items it had shown, spread over more than a viewport, is rebuilt for export: the original and its spacers are hidden, and a copy holds the recorded items at their places (masonry and table columns kept), each item once, without placeholders where an item was recorded or after the last real one, and with reserved gaps over half a viewport closed. Lists that keep their items stay untouched.
  - An item is recognized by its element, its place, or its text and media. Rows can have the same text, so in lists that make their elements anew or use them for other rows, the whole sequence that is still in view has to fit (0.6.0; earlier versions took a row for the next one like it).
  - When a list moves its rows, because it guessed the height of the ones it leaves out or because something above it grew (also older messages of a chat), the rows that already left the page move with them. Sticky headings keep the first place at which they were seen.
  - Items count from 24 px in height, or from 8 px in lists that clearly show only a part of themselves (a viewport or more of space before or after the items, inside or around their box).
  - List candidates (elements with three or more children, or with two in such a list) are found once and kept current from DOM mutations; lists outside the sampled band are skipped. On a test page with 17,400 elements and 112 scroll steps, recording took about 1 s of the 5 s of preparation.

### Data and trust boundaries

- There is no application server, account system, analytics endpoint, advertising SDK, or remote database.
- Operation status is session-scoped in `chrome.storage.session` so it survives service-worker suspension but clears with the browser session.
- Generated PDFs are temporary IndexedDB records in database `save-web-as-pdf`, store `pdfs`, with a 24-hour cleanup horizon. `takePdf` removes a record when the preview consumes it.
- Page URLs are sanitized before use; query strings and fragments are not retained as document metadata.
- Runtime messages and tab identities are validated at extension boundaries.

## 5. Key Technical Decisions

- **Searchable print output, not screenshots.** Chrome's print pipeline preserves text selection, searchability, links, and vector content. No screenshot fallback is used.
- **No print-time shrinking (0.5.9).** If anything in the printed layout reaches past the paper width, Chrome lays the page out up to 1.5 times wider and scales it down, so the content fills only part of the sheet and the rest is blank (Michelin Guide Japan: transform 0.24 × 2.0833 = 0.5 pt per CSS px instead of 0.75, about a third of the sheet blank). Preparation therefore freezes widths in viewport-height units and, when the page is no wider than the viewport on screen, sets `overflow-x: clip` on both the root and the body for the export (on the body alone it moves to the viewport and does not clip). Since 0.6.0 it does so as well when the page hides what sticks out to the right (a closed side menu, a row of slides), which widened the sheet and shrank the page before; a layout that is wider than the window as a whole stays whole. The body's vertical overflow is reset together with the clip: with a value on the root it no longer applies to the window, and a body as high as the window (`html, body { height: 100% }` with `overflow` on the body) cut off everything below the first screen in 0.5.9. `test:capture-range` checks every fixture PDF for the 0.75 pt per CSS px drawing scale. After printing, the generator also reads that scale from the PDF (`src/background/pdf-content.ts`) and compares it with the planned print scale (pages wider than 200 inches are printed smaller on purpose). If Chrome still shrank the page, it pins lengths that moved with the viewport and prints again. If the page is still shrunk, it tries two overflow steps on the page (`HORIZONTAL_OVERFLOW`). Step 1 takes out of layout what lies entirely beyond the right edge of a box that clips it, or beside a page that clips (0.6.0; slides that only `overflow-x: hidden` on the body hides printed at two thirds of their size before). Step 2 also narrows, keeping their height, the boxes inside such a clip that still cross the page's right edge. The first full-scale print then goes through the same choice of the sheet as any other; if there is none, the page is restored and the original kept. A long page can have fewer sheets than planned while it is shrunk; 0.5.9 took that for an error. Every attempt, with descriptions of what reaches past the page width at screen and paper size, goes into the `shrink` field of the preview's `PDF print diagnostics` line.
- **Clipped carousels shrink the print in every Chrome version tested.** The effect was first seen in Chrome 159 and was taken for a change in that version. It is not: absolutely positioned slides under `overflow: hidden` print at 0.5 pt per CSS px in Chromium 121 as well as in Chrome 159, and step 1 restores full scale in both (fixture `absolute-slides.html`). Rows of flex items under the same clip did not shrink the print in these tests.
- **Captured-range page strategy (0.5.9).** The export covers the captured range only: the document height, or the DOM-measured end of painted in-flow content (fixed elements excluded) plus 32 px when more than a viewport of blank follows it; the shortened range is used only when it fits one page. The range is printed on the fewest equal-height pages up to 200 inches, so the last page ends at the range end without pixel trimming. A single-page print that overflows first gets viewport-dependent lengths pinned and is reprinted. A multi-page print that gains an extra page from page breaks keeps it, unless it is blank, and only then uses the preview's last-page optimization. Previously an overflowing single page fell back to 200-inch sheets whose blank remainder had to be trimmed by pixels; a fixed bottom overlay (cookie banner) drawn at the sheet bottom blocked that trim and left a large blank, the likely cause of the Michelin Guide Japan report.
- **Viewport lengths are frozen before the first print (0.6.0).** Printing uses the paper as the viewport, so every length in vh, vmin or vmax units would grow to the paper: a 6vh heading prints at banner size, and a negative margin pulls content out of the page. Preparation reads each readable style sheet once (including `@import`, nested rules, constructed sheets and sheets in open or closed shadow trees) and freezes heights, widths, margins, paddings, offsets, font sizes, line heights, grid tracks, transforms and similar properties to their computed values. All values are read before the first one is written, because each reading after a change lays the page out again. Lengths from unreadable cross-origin sheets are found and pinned after a print that came out longer. They are recorded during preparation, because Chrome leaves viewport units at the size of the paper after a print until the viewport changes or styles are recalculated. Automatic margins are never pinned: once a late picture that lies over its frame has loaded (Gatsby and Next.js build pages that way), Chrome reports the margins of all centered boxes around it as 0 until the next full layout, and in 0.5.9 the text column of such pages jumped to the left edge. Not covered: viewport lengths on `::before` and `::after`.
- **Nothing of the page is cut off (0.6.0, `fitOnePage` in `pdf-generator.ts`, `pdfRest` and `pdfContentEnd` in `pdf-content.ts`).** Printed, a page can need more room than on screen: a display at 175 % rounds lines and borders to other pixels than paper does (often a few pixels, more than a hundred on pages with many borders), a box gets a scroll bar, a line breaks elsewhere, a floating column wants the margin below it on the sheet as well. Chrome moves to the next page as a whole what does not fit, be it a line, a picture or the column. 0.5.9 kept the first page only. In the maintainer's window (4K at 175 %) about every sixth of the saved real pages lost its last lines that way, and CSDN articles, whose main column floats and has a margin of 40 px, were exported without their text. Now the generator reads what the pages after the first draw and leaves out what the first draws in the same place too, because elements fixed to the window come again on every page.
  - Nothing remains: the sheet is cut there. An invisible box below the end, as in WeChat articles, is not worth a longer one. Backgrounds that reach more than 12 px into the next page count as something: Chrome moves the padding below a footer as a whole, and a blank strip would take its place. They do not count below a shortened range or in a multi-page print.
  - Something remains: the page is printed on a clearly longer sheet (331 px more, or 1,283). By as much as its content ends lower there than on screen, the final sheet is longer. What is nearly as tall as the page counts as a background on both sides. That takes three prints in most cases, and the PDF ends within a few pixels of the page. If the content still does not fit, more is added step by step. A sheet is accepted only after its PDF was checked, so a wrong measurement costs time or some blank paper, never content.
  - Something remains on every sheet, because it grows with the paper: all pages are kept.
  - Blank extra pages of a multi-page print, which only repeat a fixed bar, are left out the same way.
  - A floating box whose margin reaches below the end of the page (CSDN) gets this margin shortened during preparation. It counts for nothing on screen, but in print it asks for paper.
- **The paper is as wide as the window for the page's breakpoints (0.6.0).** Media queries count the window's scroll bar, but paper has none: in a window of exactly 1280, 1440, 1536 or 1920 px a page printed in its next narrower layout. If a readable style sheet has a breakpoint between the two widths (`src/page/breakpoints.ts`), the scroll bar is hidden during the export. Chrome also rounds the paper up to its own units (multiples of 1.28 px); a width that is a multiple of 32 px is printed without padding, so `max-width` rules for exactly that width hold as well.
- **The page's own paper does not count (0.6.0).** `@page` rules apply in print whatever media is emulated, unless they stand in `@media print`. Google's developer sites set margins of 0.75 inch that way: a white frame around a page that was laid out narrower than on screen. A size such as A4 split the export over several sheets. The preparation style sheet resets size, margins and orientation, and also `page`, because named pages begin a new sheet. Media conditions on the height, the orientation or the aspect ratio see the sheet as a very tall window. In readable style sheets they are replaced during the export by `all` or `not all`, whichever holds in the window. Not covered: such conditions on the `<source>` elements of a picture, for which Chrome takes the other picture from the second print on.
- **Colors as on screen (0.6.0, `src/page/color-scheme.ts`, `src/shared/color-scheme.ts`).** In print, Chrome takes every computer for one that is set to light colors, so pages that follow the computer came out in their light design, and their scripts were told of a change twice, during and after the print. The generator now passes the setting that the page sees to Chrome as an emulated media feature, which holds for the page's rules and `<picture>` sources in print as well. It does not hold for colors that the page leaves to the browser (canvas, plain text, form fields, `light-dark()`): where `color-scheme` allows both, on the root, by a meta element or on single elements, preparation fixes it to `dark`. Vector images in `<img>` can have rules of their own and get the same. The optional header and footer lines are light gray on a dark background. Page heights, numbers of prints and the last-page optimizer are not affected. Not covered: vector images with rules of their own as CSS backgrounds, if the page does not declare a color scheme.
- **Frames of other sites look as on screen (0.6.0, `src/background/embedded-frames.ts`).** Comment boxes, video players and code boxes of other sites, and sandboxed frames, run in processes of their own. Neither the emulated media nor the setting for backgrounds reaches them: Chrome printed them by their rules for paper, without backgrounds, and light text in gray. Right before the first print, the generator asks for a session with each of these frames (`Target.setAutoAttach`, nested ones included; Chrome 125 and later, older versions print as before), gives it the media that it sees on screen, and adds a constructed style sheet: `print-color-adjust: exact` and a box with the background of the root or the body, because that background belongs to no element and Chrome leaves it out. Pictures in it are placed by the box of the root, as in the window. A vector drawing cannot hold the box and gets shadows in its color. Apart from that, only a scrolled frame is changed, and nothing is read but what this takes.
  - A frame shows the page around it through its background, unless only one of the two is drawn in dark colors; then the browser gives it a canvas of its own. In print this canvas is missing if it is white. The box takes its place, also in frames of the page's own site as soon as dark colors are involved. A frame that nothing was loaded into never has a canvas, so it gets no box: scripts put such frames behind their content to notice a new size.
  - Chrome prints a frame of another process lower than it is by as much as it is scrolled: over the page below, or nowhere. Such a frame goes to its top for the print while a relative offset moves its content up, which looks the same, and its scripts get no scroll events. It is scrolled back after the print, or at once when somebody uses it. Not covered: the scroll bar of a frame that only scrolls down is missing, which leaves a dark strip in its place on a dark page.
  - Frames of one site share their process and its media. If they see different settings, which takes a `color-scheme` on single frame elements, the last one counts for all. Colors are read after the media are set, so the text stays readable in any case.
  - The step takes about 50 ms for a few frames. It is limited to 1 s, a frame that does not answer to 0.4 s, and it never fails an export. After the print the style sheets are removed; after a canceled export the frames do so themselves within two minutes.
- **Frames of other extensions are taken out (0.6.0, `src/page/foreign-frames.ts`).** Chrome does not attach the debugger to a page that holds a frame of another extension (the menu of a password manager, an assistant beside the page), and ends the session when one is added. The export failed then, with the message for protected pages. If the debugger is refused, the page agent now removes such frames, also from closed shadow trees, and until the end of the export every frame that is added. A frame that its extension adds again right away stays in the page, empty and hidden. If the session ends while the page is prepared or printed, the page is printed again, up to three times; Cancel in the debugging bar still ends the export. The frames come back to their places right after the clean-up and load again, so what somebody typed there and did not send is lost (accepted by the maintainer). Not covered: such a frame inside a frame of another site, which the page agent cannot reach.
- **Parked elements are hidden (0.6.0, `hideParkedBoxes`).** Closed drawers and buttons that are fixed just outside the window are not visible, but below the edge of the first sheet they came out at the top of the next. What a fixed bar keeps above the window, such as a closed menu, is cut off with `clip-path`: Chrome draws it over the end of the sheet before, even if the sheet with the bar is left out (Substack).
- **Revealed content is exported the way it looks in view (0.6.0, `src/page/reveal.ts`).** Finite animations are finished instead of being paused at their first, usually invisible, frame; endless ones are paused. Elements that are invisible or faint at first are followed while the page is scrolled; those that appeared are kept in their best look with a temporary style sheet, because many pages hide them again when they leave the viewport. An element that was still moving or fading when it was last seen is put where such movements end (fully visible, no transform). Left alone: what never appears, fixed and sticky elements, and slides stacked in one place, of which the page's current one is printed. The recorded look also replaces an offset in viewport units that was frozen while the element was hidden. Checked with AOS, WOW.js, ScrollReveal, GSAP ScrollTrigger, Framer Motion, plain observers and CSS scroll-driven animations, for readers at the top, in the middle and at the end of the page.
- **Pages that scroll inside a pane become ordinary long pages (0.6.0, `src/page/scroller.ts`).** When the window hardly scrolls and one pane covers at least 30% of it, that pane is scrolled instead, and then it and everything around it are allowed to grow to the full content; sections given as a share of the pane's height keep their present height. A box inside a pane counts as the page's pane only if it holds more than twice as much as the pane around it. The pane can be the body itself (`html, body { height: 100%; overflow-x: hidden }`). Checked with flex, grid, absolute and fixed layouts, Ionic, Angular Material, SimpleBar, OverlayScrollbars, Tabulator, and react-window, react-virtuoso and TanStack Virtual lists. Not covered: panes that hide their overflow and scroll by script only (perfect-scrollbar), content drawn on a canvas.
- **The export does not depend on where the reader is (0.6.0).** Preparation starts at the top of the page once everything there has come to rest (some libraries take their time to fade out what is shown only further down), measures and prints it there, and returns to the reader's position afterwards. So does every other box that was scrolled: unfolding a pane stretches the boxes around it, and the list beside an open mail would start again from its top. Before, a header with `position: sticky`, or one that a script pins, was printed where the reader had scrolled to, over the text; so were bars that stick to the lower edge, which now go to their own place if they cover their neighbours (`releaseBottomBars`). Fixed boxes are not affected (section 13).
- **Chats and other lists that never stop loading (0.6.0).** A pane that stands at its end is followed upwards (`preScrollUp`), because going to its start loads older messages, and chats that keep only a part of them then drop the newest ones. Once the range is captured, `src/page/late-items.ts` leaves out what the page adds next to it: a chat goes on loading while its start is in view, and in an unfolded pane both ends are. Without this such pages never settle and the export fails with `errorPageChanging`. Panes and feeds that were cut at their range are held at once, other pages only if they do not settle within 1.2 s. A chat returns to its end.
- **Lists that were replaced by a copy are hidden by a rule as well**, not only by an inline style: Tabulator, for one, resets the `display` of its own table when it draws again.
- **The debugger is attached for the whole export (0.6.0).** A tab in the background paints no frames, so preparation used to stall as soon as the user switched tabs. With the debugger attached first, `Emulation.setFocusEmulationEnabled` keeps the page running. The visible cost is that Chrome's "started debugging this browser" bar appears when the export starts instead of when it prints. Its Cancel button and its close button cancel the export (`onDetach` with `canceled_by_user`). As a side effect the bar no longer changes the viewport height between preparation and printing.
- **Narrow permissions.** The manifest declares `activeTab`, `scripting`, `debugger`, `downloads`, and `storage`, with no host permissions and no `tabs` permission. Do not broaden permissions without a concrete requirement and updated store justification.
- **Explicit page preparation and restoration.** Dynamic/lazy content is prepared before printing, but all temporary styles and mutations must be recoverable after success, cancellation, or error. Cleanup undoes a style only if it is still the one that was set, compared as the browser writes it (`505.40625px` is written as `505.406px`).
- **Site-specific handling only where justified.** Zhihu answer and feed behavior use targeted capture rules; general logic remains site-independent.
- **Ephemeral service worker.** Durable operation state belongs in Chrome storage rather than service-worker globals.
- **One-time local PDF handoff.** IndexedDB bridges background generation and preview without network transfer or long-lived file retention.
- **Unicode-safe filenames.** Titles and the current preview input are decoded, UTF-8 text misread as Windows-1252 is repaired (a capital letter followed by a quotation mark or similar punctuation, as in “CAFÉ”, is not taken for it unless the whole title is garbled), normalized to NFC, stripped of Windows-forbidden characters/reserved names, capped at 180 UTF-8 bytes, and given exactly one `.pdf` suffix before the save request.
- **Native save dialog before `chrome.downloads`.** When any other extension (typically a download manager) listens to `downloads.onDeterminingFilename`, Chrome drops the `filename` passed to `downloads.download()`; the most recently installed listener wins even when it suggests nothing, so the Save As dialog shows the blob URL's UUID. An own `onDeterminingFilename` listener (page or service worker) was tested and does not override a later-installed one. The native save dialog takes `suggestedName` directly and bypasses extension filename hooks. Trade-off: files saved this way do not appear in Chrome's download list. `downloads` stays declared for the fallback path.
- **No runtime UI framework; two scoped PDF dependencies.** Plain DOM/CSS and bundled TypeScript remain in use. PDF.js is bundled only for local PDF parsing/rendering and pdf-lib only for last-page box updates. Their license texts ship in `dist/licenses/`; no remote code, Node runtime, optional native canvas package, or additional Chrome permission is included.
- **Conservative final-page shortening (rarely used since 0.5.9).** It runs only when a multi-page print gains an extra page from page breaks (`optimizeLastPage: true`); single-page PDFs and pages that end at the captured range are left unchanged. All eligible inputs are limited to 64 MiB, four million render pixels, a 12-second render timeout within one hard 20-second total budget. The outer worker is terminated on every result/error/timeout/cancel, including synchronous parsing/rewrite work. Empty space is judged per pixel column against that column's colour just above the partly covered bottom edge, so solid page colours (Wikipedia's `#f8f9fa`) and columns stretched to the sheet height in print are trimmable; content touching the bottom strip, gradients (the trimmed band must be flat within 1 level), rotations, nonmatching MediaBox/CropBox values, small savings, and all failed validations preserve the original page.
- **Persistent settings and document metadata.** The supplied gear opens a three-row native-select view, with automatic/manual language and independently optional header/footer. Both default to none. Storage change events update runtime popup/editor/preview localization; native manifest localization still follows Chrome. Export snapshots choices and one local timestamp with UTC offset. Isolated metadata hosts occupy normal document flow before/after the prepared body and enter the common measurement/pagination and final-boundary pipeline. Bars and app frames that are positioned from the top of the window are moved down together with the page (0.6.0); before, a fixed navigation bar covered the header line. Canonical URL encoding preserves Unicode paths without requiring metadata CJK fonts, strips only query/fragment, and remains clickable. The metadata font is Noto Sans reduced to printable ASCII and the Latin ligatures, all that an encoded URL and a timestamp contain (24 KB instead of 556 KB, since 0.6.0); its hinting is kept, because without it older Chrome versions (seen in Chromium 121) space the text differently. The font and the PDF resources are local and licensed.
- **Localized names (0.6.1).** Chrome resolves the manifest name from `storeName`, including on the extensions management page. The default catalog is English. The UI language preference only changes the interface. Keep `extensionName` in English for the popup, settings, preview, editor and action title. Each of the 52 catalogs now has 68 messages.
- **Toolbar artwork (0.6.1).** Only `action.default_icon` uses `icons/toolbar-*.png`. The three dark paths from `icons/popup-brand.svg` keep their proportions and color. A solid white silhouette follows the outer paper contour, closing its open corner around the arrow. The arrow has the same white outline with round joins. The exposed outline is 1.08 px at 16 px, 1.875 px at 32 px and proportional to the 32 px version at 48 and 128 px. Keep `manifest.icons`, the store icon and the popup artwork separate.
- **Shared artwork (0.6.0).** The original PNG icons are the shape of `icons/popup-brand.svg` in `#323333` with a white line around everything dark. The line is 0.45, 0.45, 0.65 and 1.3 px wide at 16, 32, 48 and 128 px, because the maintainer asked for a very thin one; the shape is smaller by twice as much, so that nothing is cut off. Chrome's light toolbar is white (`#ffffff`), so the line cannot be seen there. On the dark one (`#3c3c3c`) the icon had a contrast of 1.15 to 1 without it. Above 100 % Chrome always shows the 32 px file, scaled to the display; files of other sizes in the manifest are ignored. The popup inverts its own copy of the icon in the dark theme and needs no line.
- **Popup resource links are explicit and local-first.** Website, support, and GitHub destinations are configured in `src/popup/links.ts` and open only after a user click. `CHROME_WEB_STORE_REVIEW_URL` opens the extension's review page in the Chrome Web Store (since 0.5.8). While an export runs, the links are disabled.

### Compatibility and settings reference retained from the former README

Automatic language follows Chrome's interface language (`chrome.i18n.getUILanguage()`): exact tag, then base language, then English (`resolveLocale` in `src/shared/locales.ts`). Every English variant uses `en`; `es-419` has its own catalog and other Spanish variants use `es`; `zh-HK`/`zh-MO`/`zh-Hant` use `zh_TW`; `pt` uses `pt_BR`; `nb`/`nn` use `no`, `iw` uses `he`, `tl` uses `fil`, `in` uses `id`. There is no webpage-language detection, location lookup or network translation. 52 catalogs ship. Only the active catalog and English are loaded at runtime: extension pages and the service worker fetch `_locales/<locale>/messages.json`; content scripts, which cannot fetch extension files without web-accessible resources, ask the service worker (`GET_CATALOG`, sender checked). Arabic, Hebrew and Persian set `dir="rtl"` on extension pages and on the editor toolbar's shadow host only; the saved webpage's own direction and `lang` are never changed. Popup controls use logical CSS properties, and the back arrow is mirrored in right-to-left layouts. Preferences save immediately; the settings view may widen for long labels/options and returning home restores the compact 320 px view.

Disabled header/footer reserve no document space; long canonical URLs wrap. The detailed metadata/worker decisions above and dated [verification records](PRE_RELEASE_TEST_PLAN.md) retain the former README's technical claims and their evidence boundaries.

Chrome internal/store/protected pages cannot be accessed. Another debugger or DevTools owning the source tab may conflict with export. Extremely wide pages can exceed Chrome/PDF-viewer limits even at the minimum print scale. Infinite-scroll preparation is bounded by time, iterations and height. Viewport stabilization depends on inspectable styles; cross-origin or script-generated styles can cause differences, missing content or failure. Canvas, WebGL, video, cross-origin frames and site-specific CSS are not guaranteed selectable/vector output. Zhihu feeds capture already-loaded content; supported direct answers retain the main question and target answer, and unsafe identification stops instead of selecting different content. These limits do not imply universal website support.

## 6. Coding Conventions

- Use strict TypeScript and browser-compatible ES modules.
- Prefer `async`/`await` and explicit cleanup through `try`/`finally` for debugger, page-state, and temporary-style lifecycles.
- Keep runtime message contracts and shared data shapes in `src/shared/`; narrow untrusted payloads before use.
- Keep pure rules, such as filename sanitization and print planning, separable and testable.
- Use Chrome i18n message keys for user-facing text and keep all 52 locale catalogs structurally consistent (`npm run test:i18n`). A new user-facing string needs a translation in every catalog.
- Keep extension HTML free of inline scripts and event handlers; bind behavior from bundled modules.
- Preserve the existing compact visual language. Avoid unrelated UI or architecture refactors in targeted fixes.
- Use two-space indentation and semicolons, matching the current TypeScript and JavaScript style.
- Comment non-obvious browser constraints and cleanup invariants, not self-evident syntax.
- Never introduce Node-only runtime APIs or imports such as `fs`, `path`, `child_process`, or reliance on global `process` into browser bundles.

## 7. High-Risk Areas

- **`manifest.json` and permissions:** changes affect user trust, Chrome Web Store review, and what tab data is accessible. Reconcile every change with `CHROMEWEBSTORE.md`.
- **Debugger/PDF generation:** `src/background/debugger-session.ts` and `pdf-generator.ts` manage an exclusive browser resource, hard Chrome dimension limits, rounding behavior, streams, cancellation, and page-count validation. Always detach and restore state.
- **Page preparation and cleanup:** mutations run inside arbitrary third-party pages. Fixed/sticky elements, lazy loading, CSS transforms, cross-origin stylesheets, infinite feeds, and site updates can break measurement or restoration.
- **Revealed content and panes (`src/page/reveal.ts`, `src/page/scroller.ts`):** both change how a page looks before it is printed. A rule that is too generous shows what a page keeps hidden on purpose or tears a layout apart; one that is too strict leaves blanks. Compare exports of ordinary pages before and after any change there.
- **Injected scripts:** the page agent and the editor share one isolated world with everything injected earlier into the same page. Keep them wrapped in their own scope and tolerant of a second injection.
- **Special-site capture rules:** selector changes can silently omit the intended question/answer or include unrelated content. Verify against live representative URLs.
- **Temporary PDF storage:** object/data lifetime, size, one-time consumption, and stale-record cleanup affect privacy and memory use.
- **Filename handling:** regressions can produce mojibake, invalid Windows filenames, truncation bugs, or unexpected paths.
- **Localization:** one missing or malformed key can break the popup or Chrome manifest text in a locale. Run the catalog checks after changing user-facing copy.
- **Build/package scripts:** the release ZIP must contain only browser runtime files, with `manifest.json` at its root and no source maps, TypeScript, local paths, credentials, or development tools.

## 8. Environment Variables and External Services

- No required environment variables were found.
- No `.env` files, credentials, API keys, OAuth configuration, analytics services, backend services, or external database connections were identified.
- Chrome permissions are declared in `manifest.json`; Chrome debugger access is visible to the user while active.
- The extension is expected to operate locally. Introducing any data transmission is a privacy-significant architectural change requiring explicit approval, code review, disclosure updates, and tests.
- The repository is public. Pattern searches for credentials and private keys found none (Git history on 2026-09-21, the current files on 2026-12-22). They do not replace a dedicated secret scanner.

## 9. Local Development

Prerequisites: Node.js 22.13+, npm, and Chrome 120+.

```bash
npm ci
npm run check
```

For manual testing:

1. Run `npm run build`.
2. Open `chrome://extensions` in Chrome.
3. Enable Developer mode.
4. Choose **Load unpacked** and select the generated `dist/` directory.
5. Test normal save, edit-then-save, cancellation, restricted pages, long pages, localized UI, filename behavior, and preview/download behavior.

Do not load the repository root as the extension. `dist/` is the installable development artifact.

### Cloud and CI setup

- Node.js 22.13 or newer with npm. Run `npm ci` from the repository root; it needs the registry in `package-lock.json` (`registry.npmjs.org`).
- The browser suites need a Chrome or Chromium executable (Linux default: `google-chrome`; otherwise set `CHROME_PATH`), a writable temporary profile, permission to listen on loopback, and `LANG=C.UTF-8` for non-ASCII file names. Set `CHROME_HEADLESS_MODE=old` for builds that only have the old headless mode, such as Chromium 121's `headless_shell`. `test:extension-runtime` needs a current Chrome, because it loads the extension through the Extensions debugging API. Record unsupported conditions instead of weakening the sandbox or modifying product code.
- `.github/workflows/ci.yml` runs all checks on GitHub's Ubuntu runner for every push and pull request to `main`.
- Commit and push verified work before switching machines. A remote backup does not update another local checkout automatically.
- For acceptance, provide a test ZIP that names its version and commit (not a public Release), installation steps, and a short checklist. Preserve the release-approval policy.

## 10. Build and Packaging

```bash
npm run typecheck       # TypeScript only
npm run test:filename   # Filename encoding and cross-platform safety
npm run test:export     # Print planning and export behavior
npm run test:i18n       # Catalog shape, fallback, and localization integrity
npm run test:settings   # Settings storage, generator and optimizer isolation, release checks
npm run test:popup      # Popup resources, links, review link, contrast and layout contracts
npm run test:page-layout         # Real Chrome: preparation, printing and restoration
npm run test:capture-range       # Real Chrome: captured range, feeds, panes, revealed content
npm run test:pdf-integration     # Builds first; real Chrome: last page, metadata, popup
npm run test:extension-runtime   # Builds first; real Chrome: installed extension and its flows
npm run build           # Bundle browser entry points and copy runtime assets
npm run check           # Typecheck + focused tests + build validation
npm run package         # Clean, test, build, validate, and create the release ZIP
npm run verify:release  # Validate an existing release artifact
```

- `dist/` is the unpacked Chrome extension and has `manifest.json` at its root.
- The release artifact is `release/save-web-as-pdf-vX.X.X.zip`.
- The package validator rejects common repository/development debris, including `.git`, `node_modules`, source TypeScript/maps, macOS/Windows metadata, and local-path or localhost leakage. It also requires every file that `manifest.json` names, a function scope around the two injected scripts, and a ZIP that holds exactly the files in `dist/`.
- `page/page-agent.js` and `editor/editor.js` are built as IIFEs. Both are injected into the same isolated world of a page; without their own scope their minified names overwrote each other after an edited export.
- Run `npm run check` before `npm run package`; packaging includes focused tests but is not a replacement for an explicit typecheck unless the script is updated.
- A release candidate is not complete until the ZIP is installed and exercised on clean Windows and macOS systems without Node.js or other development tools.

## 11. Deployment and Distribution

- There is no backend or website deployment pipeline in this repository.
- Development builds are loaded unpacked from `dist/`.
- Public distribution runs through the [Chrome Web Store](https://chromewebstore.google.com/detail/save-web-as-pdf/neaeibjfjpefgmibldnnalpnlhmbmamp) and GitHub Releases.
- `CHROMEWEBSTORE.md` is the store-submission source for listing copy, permission justifications, privacy disclosures, assets, and readiness checks.
- The selected public privacy-policy URL is `https://miengieh.com/save-web-as-pdf/privacy/`. It returned HTTP 200 without sign-in on 2026-10-01 and its content matched the current local processing, permissions, retention, external-link, and support-email behavior.
- CI (`.github/workflows/ci.yml`) checks pushes and pull requests; it publishes nothing. Releases and store uploads are manual.
- GitHub tags and Releases are release events, not routine backup steps. Create them only after the user explicitly approves that version for release.

## 12. Current Development Status

### Published

- Latest version: `0.6.0`, as GitHub Release `v0.6.0` and in the Chrome Web Store (both 2026-12-23). The public privacy policy was updated the same day.
- GitHub Releases and store submissions are created by the maintainer; coding sessions are refused tag pushes and Release creation (HTTP 403) and hand those steps over with exact text.
- `main` is the only branch.

### 0.6.1 (test build, unpublished)

The manifest name is localized and the action has its own high-contrast icons (section 5). The popup, settings, editor, preview, permissions and export pipeline are unchanged.

### 0.6.0 (published)

A review of the whole project on 2026-12-22 listed 44 points; the maintainer approved all but two of them (14: reloading the preview page still ends it, by decision; 31: the duplicated test harness stays) and kept the last-page optimizer unchanged. The version contains:

- Complete exports: content that pages reveal on scroll, pages that scroll inside a pane, chats and feeds in a pane that go on loading, pages whose body is as high as the window (0.5.9 exported their first screen only), pages up to 500,000 px high, long articles whose images load late or by the page's own script, lists that hold only the rows in view (all common techniques, tables and rows as low as a line of code), viewport-height text, margins and grids, and content inside `display: contents` pictures and shadow trees (section 5).
- The same PDF wherever the reader has scrolled to: bars that stick to the window no longer cover text in the middle of it.
- Exports continue when the user switches tabs or closes the popup; a reopened popup shows the running export, its Cancel button or the last failure. Cancel in Chrome's debugging bar cancels the export.
- The editor can remove frames, elements in shadow trees and elements with `!important` styles, keeps its work after a failed or canceled export, and is canceled by Escape.
- Nothing is cut off any more when a page needs more room in print. In 0.5.9 the last lines could be missing, or nearly the whole text (CSDN). Long pages with clipped carousels no longer fail. The PDF keeps the layout of the window when that is exactly as wide as a breakpoint of the page, when the page asks for paper of its own (Google's developer sites), and when its centered column holds pictures that load late (Gatsby, Next.js).
- Content that a page hides beside its right edge no longer makes the sheet wider and the text smaller. The optional header line is no longer covered by a fixed bar.
- Pages that follow a computer set to dark colors keep their dark design. Comment boxes, video players and other frames of other sites keep their colors and backgrounds (Chrome 125 and later). Pages in which another extension shows a frame, such as a password manager, can be saved.
- Correct titles are no longer damaged by the repair of garbled ones. Error text is readable in dark mode. An old save error disappears once saving works.
- No request is repeated for pictures and videos in copied feed items. Exports leave no trace in the page's markup.
- Release ZIP about 0.93 MB instead of 1.2 MB (reduced metadata font). TypeScript 7, current Chrome type definitions, unused code and four unused messages removed (67 messages per catalog).
- The icon has a thin white line, so that it can be seen on Chrome's dark toolbar.
- No new permission.

### Next recommended steps

1. Review the 0.6.1 toolbar comparison and test package with the maintainer. Wait for explicit publication approval.
2. Keep the public listing and README on 0.6.0 until the maintainer confirms publication.
3. Follow up on user reports about 0.6.0: live websites, real password managers, Windows and macOS were not part of the automated checks.
4. Open, no decision needed now: moving popup tests out of `scripts/test-last-page-integration.mjs`; sharing the Chrome test harness between the four browser suites.

## 13. Known Issues and Technical Debt

- **Fixed elements anchored to the bottom:** they still print at the bottom of each sheet (covering the end of a single-page export, as on screen). Since 0.5.9 they no longer cause a blank remainder, because pages end at the captured range. Hiding them remains a maintainer decision.
- **Feed capture limits (0.5.9):** item copies are static (canvas pixels, video frames and script state are not copied); a feed whose list container itself is replaced while scrolling is captured only from the replacement on; a list that never shows more than one item at a time is not recognized; skeleton boxes already present in an append-only list stay in the export. Real X, Instagram and Weibo pages were not tested (they need sign-in and are unreachable from the development container); only fixtures, real virtualization libraries and one real page (Michelin Guide Japan) were checked.
- **0.6.0 was tested on local pages only:** fixtures, 112 page templates from npm packages, 307 saved copies of real pages (most without scripts) and the libraries named in section 5, in Chrome 159 and Chromium 121 on Linux. Live websites, Windows and macOS await the maintainer.
- **Content that fits no sheet stays on a second page:** a page whose print needs more than 1,280 px beyond its height on screen, usually because something in it is as high as the paper and cannot be pinned, is exported on several sheets. The preview then trims the last one.
- **0.5.2 compatibility/deadline findings resolved in the 0.5.3 candidate:** the prior modern PDF.js build failed a missing-`Promise.withResolvers` probe and initialized outside the fallback `try`. Legacy initializes bundled core-js before PDF API use; actual Chrome 120 additionally reproduced `TypeError: ... is not async iterable`, resolved by a local feature-detected ReadableStream iterator in the optimization context. Actual Chrome 120 controlled PDF tests establish a narrower project baseline than upstream's advertised Chrome 125+ legacy support; they do not establish every site or OS. Dependency versions and manifest minimum are unchanged.
- **Deadline scope:** the prior 20-second loop-boundary budget was cooperative only. The new client deadline starts before worker construction and terminates its complete parser/render/scan/rewrite/validation context; no nested parsing worker is created. Timeout keeps the original PDF with a visible notice; user cancellation creates no object URL. The budget is for optional optimization, not Chrome printing or webpage preparation.
- **Conservative limitations:** gradients/full-page backgrounds, unusual boxes/rotation, unsupported nonidentity transfer filters, resource limits and failed validation keep the complete original with diagnostics. Worker raster detection does not rewrite body text/images. Full image extents and annotations are included even for soft masks.
- There is now a controlled real-Chrome PDF/settings/lifecycle suite, but it does not replace installed full-flow, manual website and OS acceptance.
- CI runs no secret scanning.
- The 640×400 store screenshot shows the installed 0.6.0 popup. Future UI changes must refresh it before a store submission.
- Actual VoiceOver announcement and a reliable navigation/tab-close interruption test were not completed in the current automation environment. Docked DevTools did not reproduce a debugger conflict because the tested Chrome build allowed the export to complete.
- Chrome printing remains sensitive to cross-origin stylesheet access, canvas/media content, virtualized lists, viewport-dependent layouts, lazy resources, and site DOM changes.
- The editor's pointer-driven selection needs continued keyboard/accessibility review.
- Local-only prompt/analysis Markdown files must be reviewed intentionally before any future commit; do not assume they belong in the public repository.

## 14. Git Workflow

This section is the default authorization model for future AI-assisted work in this repository.

1. Before editing, read this file, inspect the actual working tree, identify the active branch and remote, and review uncommitted and unpushed work.
2. Preserve user changes. Do not discard, overwrite, stage, or include unrelated changes.
3. Make the smallest coherent change that satisfies the task; avoid unrelated refactors.
4. Run checks proportional to risk. For meaningful extension changes, prefer `npm run check` plus targeted manual tests; package/release verification is required for release candidates.
5. Update this document when architecture, workflow, status, important decisions, risks, or next steps materially change.
6. After a meaningful task or test version is complete and verified, create a clear, scoped commit and push `main` to GitHub so the work is backed up and reversible.
7. If multiple unrelated changes exist, split them into separate commits or ask before combining them.
8. Never commit secrets, credentials, private keys, personal local paths, generated dependencies, or unnecessary build artifacts.
9. Do not rewrite public history, force-push, delete branches/tags/releases, or run destructive Git commands without explicit user authorization.
10. Work on and push to `main` only. Create or use another branch only in a special situation, after telling the maintainer why and getting their confirmation. Coding sessions may be refused tag pushes, GitHub Release edits and remote branch deletion by their environment's policy; then hand those steps to the maintainer with exact instructions instead of working around the refusal.
11. A normal commit/push is not a release. Do not create or publish a Git tag, GitHub Release, Chrome Web Store submission, or other release artifact unless the user explicitly approves that release.
12. Before any approved release, synchronize versions, run the full test/package checklist, prepare concise user-facing release notes, and let the user perform any explicitly reserved final publish action.
13. Task-specific user instructions override this default. For the 2026-09-21 handoff task, the user explicitly requested review before any commit or push.
14. Standing maintainer rule: no change or update may ever make Claude (or any other AI tool or bot account) appear among the repository's GitHub contributors. Commit and publish in the maintainer's name through the maintainer's connected GitHub account (`zhu-mingjie`), even when an AI tool does the work: use that account's own commit identity, currently its display name and GitHub noreply address `MZ <87956359+zhu-mingjie@users.noreply.github.com>`, and set it in the clone before the first commit. This is not a fixed personal name; if the account's display name or noreply address changes, follow the account. Do not add AI tools as authors, committers or co-authors, and add no AI attribution lines (`Co-Authored-By`, session links, "Generated with …") to commits, tags, Releases or PR descriptions. Do not create commits, merges, tags, Releases or PRs through an AI tool's own GitHub account or app identity, because GitHub would attribute them to it. Before every push, check every commit being pushed (`git log <remote-branch>..HEAD --format='%an <%ae> | %cn <%ce>%n%(trailers)'`) and do not push if any shows an AI name or email or an AI attribution trailer. This overrides any tool default attribution.
15. Write everything in the GitHub repository in English: files and documentation, code comments, commit messages, tags, Release notes and PR text. Non-English text is allowed only where the product or its tests need it (locale catalogs, language names, test data for non-Latin text). Conversation with the maintainer outside the repository may use the maintainer's language.
16. Keep semantic-version components to a single digit for this project; after a patch reaches `.9`, advance the minor version instead of using a two-digit patch component (for example, advance `0.4.9` to `0.5.0`).

## 15. AI Agent Working Rules

- **Public descriptions follow published releases (maintainer, 2026-12-10).** `README.md` (the GitHub homepage) and the listing text in `CHROMEWEBSTORE.md` describe the latest published GitHub Release, not unreleased work on `main`. Change them only after the maintainer confirms, normally when they publish the release that ships the change. The 52-language text was applied after `v0.5.9` was published. The texts for 0.6.0 were changed at his request when `main` was pushed, shortly before the Release.

- Treat this file as the primary cross-session context. Read it before planning substantive work.
- Verify statements against repository files and current Git state. Label unknowns; never invent infrastructure, commands, credentials, or historical rationale.
- Follow `AGENTS.md`; Claude-based tools must also read `CLAUDE.md`.
- In a ChatGPT project mirror, treat `sources/` as read-only synchronized reference material.
- Stay within requested scope. Do not modify business logic during audits, documentation-only tasks, or diagnosis-only tasks.
- For Chrome extension changes, protect MV3 compatibility, declared-permission minimality, service-worker ephemerality, CSP constraints, cleanup invariants, localization parity, and browser-only runtime compatibility.
- Never add remote code execution, runtime-loaded scripts, telemetry, data transmission, or broader permissions without explicit approval and corresponding privacy/store documentation.
- Inspect generated bundles for Node-only runtime dependencies and local-path leakage before release.
- Report tests actually run and their results; do not claim manual browser or cross-platform coverage that was not performed.
- At handoff, summarize changed files, validation, Git status, remaining risks, and the safest next action. Add an entry to [HANDOFF_LOG.md](HANDOFF_LOG.md) when the information will help the next session.
