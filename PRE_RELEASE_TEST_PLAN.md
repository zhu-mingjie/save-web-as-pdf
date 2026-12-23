# Test Plan and Verification Records — Save Web as PDF

What a release candidate has to pass, and what was actually checked for each version, newest first. Automated checks, the maintainer's own acceptance and postponed coverage are kept apart: a result in one of them is no evidence for another. The checks themselves are described in [DEVELOPMENT.md](DEVELOPMENT.md).

## 0.6.0 — acceptance by the maintainer (accepted on 2026-12-22)

Install the test ZIP over the previous unpacked folder and reload the extension in `chrome://extensions`. The changes affect how pages are prepared, so ordinary pages matter as much as the new cases.

On 2026-12-22 the maintainer reported no problem with the functions of the third test ZIP, built from `4649239`, and accepted the fifth, built from `632afa3`, for publication. The fourth and the fifth differ from the third by the four icons only. Which of the points below his tests covered was not recorded, so the boxes stay open.

- [ ] Pages with entrance animations (product and landing pages): nothing is blank, nothing is shifted or doubled
- [ ] Web apps that scroll inside a pane (documents, chats, mail): the whole pane is saved, bars stay above and below it; a chat ends with its newest message
- [ ] Scroll to the middle of a page whose header stays at the top of the window, then export: the header is at the top of the PDF and covers nothing
- [ ] Pages that keep only the visible rows (long tables in web apps, code viewers, long lists): every row is there once and the columns line up
- [ ] Any ordinary page: it fills the sheet as it fills the window, its last lines and its footer are in the PDF, and no blank strip follows them
- [ ] Wikipedia and CSDN articles: complete, not only the first screen or the top bar
- [ ] Michelin Guide Japan, a long article with many images, a feed, a WeChat article, a Zhihu answer: as good as in 0.5.9
- [ ] Switch to another tab during an export; close the popup during an export and open it again; cancel from the reopened popup
- [ ] Set the computer to dark colors and export a page that follows it (a WeChat article, GitHub without signing in): the PDF is dark as in the window, all text can be read, also in the header and footer lines; after the export the page looks as before
- [ ] An article with a comment box, a share button or an embedded video or code box: colors and backgrounds as in the window
- [ ] With a password manager or an assistant that opens a menu or box in the page: open it, then export; the PDF does not contain it, and it is back afterwards
- [ ] Edit Before Saving: remove an embedded frame, cancel an export, press Escape; the removed parts stay removed
- [ ] Header and footer with URL and time; dark theme; one other interface language
- [ ] The toolbar icon in Chrome's dark mode: it can be seen, and in light mode it looks as before
- [ ] Chrome's debugging bar now appears when the export starts; its Cancel button stops the export

## 0.6.0 — automated verification, 2026-12-22

Package `save-web-as-pdf-v0.6.0.zip`, the one to publish: 939,655 bytes, 78 files, built from commit `632afa3`, SHA-256 `15bec8b263764280e850b21de41e10370277545b77aa71b6a8dc426c1edf5966`. Later commits change documents only. It replaces the test packages built from `74469cd`, `8429996`, `4649239` and `186e067`.

The results below were obtained with the package from `4649239` (938,809 bytes, SHA-256 `b3403440efc3b6bb0ffc815c80cb7c1c60a829bdcac5667c1a3ba1536e8af61b`). The new one has the same files except for the four icons. For it, `npm run check`, `npm run package`, `npm run verify:release` and `test:extension-runtime` were run again and pass, and the pinned icon was looked at in the toolbar of Chrome, dark and light, at 100, 125, 150, 175 and 200 %.

| Check | Chrome 159.0.8154.112 | Chromium 121 (old headless mode) |
| --- | --- | --- |
| `npm run check`, `npm run package`, `npm run verify:release` | pass | – |
| `test:page-layout` | pass | pass |
| `test:capture-range`, 1280 × 900 at 100 % | pass | pass |
| `test:capture-range`, 1366 × 768 at 175 % | pass | pass |
| `test:capture-range`, 2180 × 1250 at 175 % (4K display) | pass | pass |
| `test:pdf-integration` | pass | pass |
| `test:extension-runtime` | pass | not possible (needs the Extensions debugging API) |

New cases were run against the code before each fix and failed there.

### Colors, embedded frames, frames of other extensions

- 307 copies of real pages (described below), exported on a computer set to light colors: no page fails. Text and size are the same as with the package from `8429996`, except for a CSDN page that changes by itself and one character on another page. As pictures, 275 are the same and 25 differ in their frames only, which have their colors and backgrounds now (Disqus comments, share buttons, code boxes). The other 7 change by themselves: a random number, a few pixels.
- The same pages on a computer set to dark colors: no page fails, heights and numbers of prints are the same as in light. 26 pages follow the computer (WeChat articles, GitHub, blogs) and come out dark as in the window; before, they came out in their light design. The 61 pages that follow the computer or hold visible frames were exported again with the final code.
- 44 visible frames of these pages compared with the window: the mean difference per color value went from 37 to 16 of 255. What is left are mostly boxes that lie over the frame in the window.
- About 45 small pages with one frame each, side by side with screenshots, most of them in light and in dark: frames of the same and of another site, sandboxed, refused, failed, never answering, with a PDF, a vector drawing, a picture, plain text, XML, `data:`, `blob:` and `javascript:` addresses, strict security policies, gradients and patterns of every kind, scaled, turned, rounded, and scrolled ones with fixed, sticky and snapping parts; the main ones also at 175 % and in a page zoomed to 150 %. What differs from the window: the missing scroll bar of a frame that only scrolls down. A page with an open message box in a frame and one with a frame of the Chrome Web Store cannot be saved, as before.
- Frames of another extension in twelve ways (between elements, in closed shadow trees, added again at once or by a timer, on scroll, late, during the print, and with attributes that the extension resets), in headless mode and in a visible window: every page is saved, and every frame is back at its place once, loaded, with no new step in the history. The package from `8429996` saved none of the pages that hold such a frame at the start.
- Cancel in Chrome's debugging bar, pressed at fifteen moments between preparation and print in a visible window: the export stops, no preview opens and nothing is left in the page.
- The unpacked package in a visible window (Xvfb), with the debugging bar: the frames of another extension, embedded frames in light and dark, the editor, and 25 fixture pages.
- Restoration: 31 pages on a dark computer, no style changed. Frames keep no style sheet, see no change of the color setting and no scroll event, and are scrolled as before; after a canceled export they get rid of the styles themselves.
- Time: about 50 ms more with one frame, about 1 s more with 60 frames on the busy test machine. The search for dark colors takes 0.1 to 0.5 s in a page with 60,000 elements.
- Chromium 126 and 141 (`headless_shell` builds, which do not print frames of other processes at all): all steps through the debugger work. Not checked with these versions: the look.

### Complete exports, compared with 0.5.9

Done with the package from `8429996`. The first comparison above shows that the final one exports these pages in the same way, apart from the frames.

- 112 page templates from npm packages, exported with 0.5.9 and 0.6.0: the text of three differs. The last line of AdminLTE's `pages/tables/simple.html` is no longer cut off, and two demos of AOS (entrance animations) show their boxes, of which 0.5.9 left most blank. As pictures, the others look the same. `invoice-print.html` fails with both versions in the test setup, because the page calls `window.print()` itself. Exports from the top, the middle and the end of the pages are the same, except for two pages that change by themselves (a random text, a layout script).
- 307 copies of real pages that people saved with SingleFile (108 home pages, articles from WeChat, CSDN, cnblogs, Zhihu, Juejin, Jianshu, Wikipedia, GitHub, blogs and news sites; most without scripts), exported with both versions at 1280 × 900. No page fails. 21 pages came out of 0.5.9 with their first screen only or nearly without text and are complete now. Where 0.6.0 has less text, it is a closed dialog or menu outside the window, or a blank last sheet. Mean time per page 4.8 → 3.8 s, at most four prints.
- 149 of these pages also at 2194 × 1250 and 175 % (4K display): in 0.5.9, 12 with their first screen only or nearly without text and 24 without their last lines; all complete in 0.6.0. Mean time 4.4 → 4.2 s; 147 pages take at most four prints, the others five and six.
- These PDFs were also compared with screenshots of the window, the last 420 px once more by themselves. What still differs: boxes that are fixed to the window (bars at its lower edge stand at the end of the PDF, centered dialogs in its middle), backgrounds that are fixed to the window (stretched over the whole page), and, at that time, frames of other sites (without background colors).
- Restoration: after 140 exports at 175 % scaling, from the top, the middle and the end, markup and the scroll positions of all boxes were as before, except for whitespace that Chrome rewrites in existing `style` attributes (9 pages).
- Rows of numbered test lists that reached the PDF, 0.5.9 → 0.6.0: Clusterize.js table 7 → 100 of 100; keyed table with a wrong height guess 11 → 60 of 60; rows reused in place 8 → 60 of 60; block of rows that is moved 9 → 60 of 60; posts emptied outside the view 2 → 15 of 15.
- Time: a page with 17,400 elements is prepared in about 5 s, one with 54,000 in about 18 s. A page with 12,000 elements sized in `vh` and a virtualized grid of 13,500 cells ran into the 20-second limit in 0.5.9; they are now prepared in 2.5 s and 5.4 s.
- The unpacked ZIP was loaded in a normal window (Xvfb) with Chrome's debugging bar visible, and 25 fixture pages were exported.
- Not tested: live websites, Windows, macOS, a real download manager. Not covered by design: viewport lengths on `::before` and `::after`, panes that scroll by script only, content drawn on a canvas.

## 0.5.6 to 0.5.9 — verification records

Summaries; details are in the entries of the same dates in [HANDOFF_LOG.md](HANDOFF_LOG.md).

- **0.5.9 (2026-12-10 and 11):** `npm run check` and all four browser suites, including the new `test:capture-range`, pass in Chrome 158 on Linux; popups in all 52 languages without overflow, right-to-left editor flow. The maintainer confirmed the Michelin Guide Japan export on Chrome 159 on Windows (4K at 175%) on 2026-12-11. CI runs all suites since then. Not tested: real X, Instagram and Weibo feeds, macOS.
- **0.5.8 (2026-12-09):** `npm run check`, `test:page-layout`, `test:pdf-integration`, `test:extension-runtime` pass; the unzipped package loads in Chrome 158 with the new summary and an enabled review link.
- **0.5.7 (2026-12-03):** the same four pass, with new cases for coloured page backgrounds and stretched columns. The maintainer reported it tested OK before the release.
- **0.5.6 (2026-12-03):** `npm run check` and `test:extension-runtime` pass. In a real window (Xvfb), the native save dialog kept the page title as the file name with and without another extension listening to downloads; Escape saved nothing. Not run: Windows, macOS, a real download manager.

## 0.5.5 layout/metadata verification — 2026-10-09–10

- `scripts/check.mjs` passes typecheck, focused tests and build. No UI, permissions or dependency updates; version identifies this test candidate.
- `test:page-layout`: production preparation/generator with real Chrome protocol, 8 local cases each on Chrome 154.0.8037.98 and actual Chrome 120.0.6099.109 old headless. Covers root/body `height:100%`, header/footer/both/none, short and 19,500 px long content, root CSS scaling, constrained body and a real post-preparation mutation. Short pages require one print/one PDF page; long requires one print/two PDF pages. Searchable start/end text, body and metadata links, first/last metadata placement, and style/node/font restoration pass. Real changes still reject before printing.
- Same suite against previous source `15a75a2` reproduces a false `errorLayoutChanged` on a stable scaled root and unwanted short-page pagination with percentage-height metadata. This provides before/after evidence for the two repaired defects, rather than proving the unvisited user's exact page has the same cause.
- Actual unpacked 0.5.5 Chrome 154: local percentage-height fixture passes full-save, edit-save, production preview/worker, language update, resources/storage/CSP and active cancel/no new preview. Root/body height overrides and fonts restore. Native file dialog and Windows installation are not claimed.
- Representative direct Wikipedia access timed out; Chrome's network error page was excluded. Exact failing URL/header/footer combination and browser build are pending. The user should retest the original pages. Previous PDF raster/optimizer/platform/site evidence remains historical; it was not repeated without a relevant change.
- Package and verify-release pass: 0.5.5 ZIP, 3,108,175 bytes, 222 runtime files, archive-root manifest, SHA-256 `04a3bc4235bda48252a184c7d4a3e16527e6a3ca9d6ef5cdab1f969827cfd7e1`. Test ZIP only, no tag/Release/store operation.

## Prior 0.5.4 UI-only verification — 2026-10-09

- Existing `scripts/check.mjs` passes typecheck, focused filename/export/i18n/popup/settings checks and build. No business TypeScript, permissions or dependency changes; PDF integration and full export acceptance were not rerun for this presentation-only revision.
- Actual Chrome 154 and Chrome 120 (old headless mode), local popup fixtures: all 11 translated layouts fit without label wrapping/overflow; all three labels have locale-appropriate colons. Chinese settings are 320×199 CSS px with 12 px label/control spacing and aligned 237 px dropdowns. Return and gear are both 18×18 px. The supplied SVG carets are 14×14 px and inset 10 px from the control edge.
- Long synthetic labels/options independently expand the settings width to about 436/475 px. Back and Escape restore the unchanged 320 px home width. Dark theme and local icon resources were visually checked. Native selects, stored values and existing event handlers are retained.
- Both uploaded icons match the copied repository files byte-for-byte. UI screenshots were inspected; no Windows/Linux acceptance or 11-language human translation acceptance is claimed.
- Package/build and verify-release pass. 0.5.4 ZIP: 3,107,877 bytes, 222 runtime files, SHA-256 `7b36499a58003910830369b74a0ecbe0684282e9dcba0e21a4fe66023730b412`; archive-root manifest and both new SVGs verified. No public Release/tag/store operation is authorized.

## Prior 0.5.3 controlled verification — 2026-10-09

- [x] `scripts/check.mjs`: TypeScript; filename, print planning, i18n (11 catalogs/73 keys), popup, and new settings/compatibility tests; production build.
- [x] Mocked Chrome debugger: three adaptive two-page attempts followed by a maximum-height one-page result carries `optimizeSinglePage=true`, with attempt diagnostics. Normal adaptive single-page output remains excluded.
- [x] Local controlled PDF matrix in **actual Chrome 120.0.6099.109** (old headless mode) and **Chrome 154.0.8037.98** on macOS: 11 text/link/image/table/SVG/light/shadow/background/nearly-full/normal-single/fallback-single cases. Text, annotations, earlier page boxes and production post-write render validation pass. The representative two-page remainder is 14,400 → 203.677 pt; fallback one-page input is 14,400 → 8,978.924 pt with final links retained. Safely shortened cases have about 14–15 pt raster-measured bottom space (4 mm plus raster safety).
- [x] All 16 header/footer combinations on both short and multi-page fixtures (32 combinations): metadata appears once per enabled position, header only first and footer only final, with no lost final marker or annotations. Default none/none creates zero metadata nodes.
- [x] Separate three-page metadata fixture: first/last placement is preserved and the middle page has neither timestamp nor source-URL annotations.
- [x] Long Chinese/Arabic URL paths use valid canonical encoding, wrap and retain clickable targets without query/fragment. One explicit timestamp is shared by both ends; positive fractional and negative timezone offsets are unit-tested.
- [x] A 19,185 CSS-pixel body plus header/footer is replanned into two safe pages, each ≤200 inches; no overlap or oversized last page is introduced.
- [x] Native popup selects: defaults, actual locale options, persistence across reload, manual Chinese and restore automatic English, failed-write rollback/feedback, invalid old values, Escape/back. Visual screenshot confirms 320 px layout and content-driven three-row height. The supplied gear resource is copied unchanged; runtime icons are local.
- [x] Missing ReadableStream async iterator simulation; actual Chrome 120 initialization and PDF handling. Initial actual Chrome 120 failed with “not async iterable” before the targeted adapter. Legacy's bundled compatibility covers newer Promise APIs in that browser; “legacy” alone is not treated as evidence.
- [x] Deliberately infinite synchronous worker: actual total deadline ends at approximately 20,001–20,011 ms, calls terminate, stops subsequent messages, and cancels without success. Cancellation stops work and a subsequent real optimization succeeds. Missing worker constructor/resource and stale callback simulations preserve isolation/fallback. No nested parser worker survives termination.
- [x] Current Chrome 154 loads the unpacked build using its extension debugging protocol; extension-local storage, local Noto/font/CMap/worker resource URLs and the unmodified production preview run under actual extension CSP. The initial targeted smoke test seeds a locally generated PDF handoff record; the same test then activates the real toolbar action on a local fixture and exercises full-save and edit-save with URL/time metadata, Chinese naming, immediate language updates inside the closed editor shadow root, and removal of temporary metadata/font/editor resources. The background-tab animation-frame cleanup stall found here is fixed with a bounded wait. A real toolbar export canceled during preparation opens no new preview and restores its controls; cancellation during final source cleanup also closes any just-created preview. This automated controlled-flow coverage is distinct from the maintainer's actual file dialog and real-site acceptance.

Commands: `npm run check`, `npm run test:pdf-integration`, `npm run test:extension-runtime` (current Chrome with Extensions debugging API), `npm run package`, `npm run verify:release`. Set `CHROME_PATH` to test another executable; Chrome 120 on this Mac requires `CHROME_HEADLESS_MODE=old`. Chrome 120's newer headless/headed launch crashed on this macOS host; no installed-extension Chrome 120 acceptance is inferred from old-headless controlled tests. `PDF_TEST_OUTPUT_DIRECTORY` optionally saves before/after PDFs and settings screenshots outside the source tree.

The 20-second optimization budget starts before task construction/copy and includes parser startup, decode, render, scan, rewrite and validation. One absolute deadline is passed into the worker, so initialization consumes the same budget. It does not claim a 20-second maximum for the entire webpage-preparation/Chrome-print operation. Timeout keeps the valid original with a visible notice. Cancel hides processing controls and never constructs a success object URL; closing the preview terminates its task and revokes any existing URL.

### Validated test package

- Version: `0.5.3`; `minimum_chrome_version` remains `120`.
- ZIP: 3,106,982 bytes (about 2.96 MiB); 220 runtime files, with `manifest.json` at the root. Build/package and `verify:release` pass. The former 0.5.2 test ZIP was about 728 KiB; growth is local legacy compatibility, parser, CMaps/standard fonts, Noto Sans and license resources.
- SHA-256: `7800ceb6aedf888069c54c9e711d9bfbc335a8c0d40fd1b48febd8bfe6b45f4f`.
- No personal paths, real file URLs, local development server addresses, source maps, TypeScript or dependencies directories in the archive. Binary font/CMap resources are inspected as files rather than decoded as text. The path scanner distinguishes PDF.js's generic diagnostic “file:// URLs” from a real file URL; a targeted test confirms actual path/authority URLs are still rejected. Upstream guarded Node-only branches are not used in browser processing; `process` is compile-defined as undefined and no external Node/native runtime module is loaded.
- Source backup is on `fix/pdf-height-settings`, preserving the preceding unpushed cloud-handoff document commit. No Release/tag/store operation accompanies this ZIP.

### Awaiting maintainer acceptance at that time

- [ ] Install the 0.5.3 ZIP on the reported Windows machine; exercise short/adaptive and long/final-remainder pages, full-save/edit-save, preview/download, settings persistence and optional metadata.
- [ ] Windows/Linux current candidate installation and platform-specific behavior. Prior maintainer reports below are historical, not this version's acceptance.
- [ ] Ordinary installed Chrome 120 complete workflow and every-site compatibility. Controlled Mac minimum-version and current-extension smoke coverage are narrower evidence.
- [ ] Actual download Save As interaction and manual per-locale/screen-reader acceptance. Existing naming tests and prior installed results below remain valid historical evidence.
- [ ] Before approved publication: update the public website privacy policy and store screenshot/disclosures to reflect persistent settings. No public Release, tag or store action in this task.

Full-save and edit-save converge on the same generator and preview worker in source. No Wikipedia or other maintainer-designated real website was visited for testing, and no full clean-device or 11-language manual matrix was repeated. Unsafe full backgrounds, unsupported filters/page transforms, large inputs and failed verification retain the original complete PDF with an explicit diagnostic reason; a fallback is not counted as repaired height behavior.

## Prior maintainer verification — do not repeat as a release blocker

- **Windows without development tools:** the maintainer reports successful installation and use on a Windows computer without Node.js, npm, TypeScript, esbuild, or project dependencies.
- **macOS:** the maintainer reports successful testing on macOS. No unreported machine or browser details are inferred.
- **Previously designated real websites:** the maintainer reports the designated Zhihu and other real-site cases passed for the version they tested. Future real-site compatibility checks remain with the maintainer unless a new request says otherwise.

These results establish prior platform and compatibility coverage. They do not claim that the maintainer has already accepted the 0.5.2 beta.

## Historical 0.5.2 final-page-height verification

- [x] Pure boundary tests confirm the centralized 4 mm padding, raster safety allowance, minimum-benefit threshold, and invalid-input fallback.
- [x] Real Chrome-generated two-page PDF with a short text remainder keeps two pages and changes only page 2 from 14,400 pt to 203.677 pt high.
- [x] Real Chrome-generated three-page PDF keeps all earlier page boxes unchanged and shortens only page 3.
- [x] Final content ending in an image, table, SVG, external link, shallow-color text, or shadow remains present and passes the post-write text/annotation/render validation.
- [x] A full-page gradient background remains at the original height because its lower boundary is not safe to treat as redundant whitespace.
- [x] A nearly full final page remains unchanged when the safe reduction is below the configured minimum; a single-page PDF remains byte-for-byte unmodified by this feature.
- [x] Page count, earlier page boxes, final-page extracted text, annotations, PDF envelope, and the white-composited rendered top region are checked after rewriting; any failure returns the original valid PDF.
- [x] The representative before/after PDFs were reopened with Poppler. Both have two pages; page 1 remains 720.96 × 14,400 pt, while page 2 changes from 720.96 × 14,400 pt to 720.96 × 203.677 pt. The top content render is visually unchanged.
- [x] Historical resource guards: 64 MiB input, four million render pixels and a 12-second render timeout. The old 20-second loop-boundary deadline was cooperative, not a proven hard total limit; 0.5.3 replaces it with worker termination.

The controlled matrix ran on 2026-10-02 with Headless Chrome 154 on macOS against local fixtures. It does not replace maintainer acceptance of the installed ZIP, the existing clean-device matrix, or the maintainer-owned website list. Full-save and edit-save both converge on the same preview-side optimizer by code path; an installed-extension manual edit-flow regression was not repeated in this automated run.

## Historical 0.5.2 automated verification

Record the actual result when the candidate is built:

- [x] TypeScript typecheck
- [x] Filename regression tests, including Unicode, illegal characters, reserved names, blank input, byte limits, and repeated `.pdf` suffixes
- [x] Export-plan regression tests, including the single-page boundary, maximum-height fallback, long-page planning, page counts, and PDF header/EOF validation
- [x] All 11 locale catalogs have matching keys and valid placeholders
- [x] Popup/source checks
- [x] Production build
- [x] Release-package validation, archive-root manifest, and absence of source/development debris
- [x] Runtime bundles contain no Node-only API or personal/local path leakage

These checks passed on 2026-10-02 using the 0.5.2 beta. The validated 728 KiB archive contained 30 runtime files with `manifest.json` at its root, including the local PDF worker and both third-party license texts.

## Prior 0.5.1 controlled Chrome regression

Use local pages rather than repeating the maintainer's designated real-site list.

- [x] Clearly short page exports as one complete page.
- [x] Near-boundary and rounding cases terminate after bounded attempts.
- [x] A nominal single-page plan that Chrome renders as two pages is remeasured and replanned with the verified 200-inch maximum paper height.
- [x] Pages slightly above the single-page limit, around twice the limit, and substantially longer export as complete multi-page PDFs with a shorter final page where applicable.
- [x] Top, middle, and final markers are present; links and images cross page boundaries without the final content being dropped.
- [x] Preview receives the complete PDF rather than only its first page.
- [x] An automatic Chinese or mixed-language title is used for the actual downloaded filename.
- [x] A manual filename edit made immediately before saving controls the actual downloaded filename.
- [x] Blank input, long/invalid input, repeated saves, one-page output, and multi-page output preserve the shared safe filename rules.
- [x] Canceling the Save As dialog does not report a completed download.

These checks were completed in Chrome on macOS on 2026-10-01 with the installed 0.5.1 package and controlled local pages. The forced-break regression reproduced the historical unexpected two-page outcome from an initial single-page plan; the accepted result was a complete two-page PDF whose first page measured 200 inches high. A 50,000 CSS-pixel fixture produced three 200-inch pages. PDF header/EOF, page count, marker text, link annotation, preview page count, and rendered pages were inspected. A short page also completed through Edit Before Saving and opened a complete one-page preview with the expected title. The Save As cancellation produced no file.

## Prior 0.5.1 auxiliary and interruption checks

- [x] Keyboard focus order and visible focus for popup and preview controls
- [x] Enter/Space activation, Escape dismissal, cancellation, and retry state restoration
- [x] Empty status/error region remains absent; a long error remains scrollable and readable
- [x] Accessibility-tree names and disabled state for buttons, icon links, progress, errors, and the disabled rating entry
- [ ] Actual screen-reader announcement of progress and errors
- [ ] DevTools/debugger conflict reports an error and releases state cleanly
- [ ] Navigation or tab closure during export releases temporary DOM/styles and debugger state

Keyboard order, accessible names/states, cancellation, and successful retry were exercised in the installed extension. Empty-region and maximum-height error behavior are covered by the popup source/layout regression checks; a synthetic long runtime error was not injected into the release build. VoiceOver was not enabled, so an actual screen-reader announcement is not claimed. Docked DevTools did not reproduce a debugger conflict in the tested Chrome build: export still completed and cleanup succeeded. Navigation/tab-close interruption could not be exercised reliably through the attached browser-control session and remains manual follow-up coverage.

Static source or accessibility-tree inspection may support these items but does not count as an actual screen-reader announcement test.

## Deferred by maintainer

- Manual end-to-end testing of every one of the 52 supported locales is postponed pending real-user feedback. Automated popup/editor rendering of all 52 (overflow, `lang`, `dir`) and the right-to-left flow for Arabic, Hebrew and Persian ran in Chrome 158 on 2026-12-10.
- Continue automated catalog-key, placeholder, fallback, typecheck, build, and package checks.
- The editor's pointer-based element selection remains a known accessibility limitation unless a separate keyboard selection workflow is implemented.

## Chrome Web Store work — maintainer owned

- Keep the dashboard disclosures and the website's privacy policy in line with `PRIVACY.md` and `CHROMEWEBSTORE.md`; both change with 0.6.0 (see the readiness list in `CHROMEWEBSTORE.md`).
- Upload the approved ZIP and submit it.

The repository work may verify that the public policy URL is reachable and that a real current screenshot exists, but it must not mark dashboard or submission steps as done without the maintainer.

## Packaged-extension acceptance procedure

This procedure was moved from the former README. It records required steps, not a new test result.

1. Build the candidate with `npm run package` under the authorization rules in [RELEASING.md](RELEASING.md), or obtain the identified, already validated test ZIP. Record its version, source commit and checksum.
2. Copy the same `save-web-as-pdf-vX.X.X.zip` to the target Windows, macOS or Linux computer. Use a clean Windows/macOS system without Node.js or other development tools for the required release-candidate checks; record Linux coverage separately.
3. Extract the ZIP into an empty folder. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the extracted folder directly containing `manifest.json`.
4. Exercise full-save and edit-save, Undo/Redo/Restore, cancellation and retry, searchable/selectable text and links, preview, automatic/manual filenames and the actual download dialog. Check short/long PDFs, final-page shortening or safe original fallback, and optional header/footer placement and settings persistence.
5. Record OS, Chrome version, extension version, observed results and deferred cases. Use the existing scoped test records above; do not repeat already accepted maintainer site lists without a new reason. A successful build or ZIP validation does not count as browser, minimum-version or cross-platform acceptance.

## Documentation audit — 2026-10-10

The README's existing controlled Chrome 120/154, settings, metadata and worker-lifecycle claims are preserved in the dated records above; no new runtime tests were performed for the documentation-only homepage rewrite. GitHub's live latest-release API confirmed published v0.5.5 with `save-web-as-pdf-v0.5.5.zip` (3,108,175 bytes; SHA-256 `04a3bc4235bda48252a184c7d4a3e16527e6a3ca9d6ef5cdab1f969827cfd7e1`). Earlier “test ZIP only/no Release” statements describe their original sessions; later authorized publication is recorded in `PROJECT_CONTEXT.md`. Outstanding original-Wikipedia, Windows/Linux, installed Chrome 120 and manual accessibility acceptance remains outstanding.
