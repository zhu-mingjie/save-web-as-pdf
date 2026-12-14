# Project Context — Save Web as PDF

> Primary source of truth for project context across AI tools and development sessions.
>
> Last reviewed: 2026-12-10. `main` holds 0.5.9 (52 interface languages, captured-range export, bounded feed capture), not yet published; the latest published GitHub Release is `v0.5.8`. Section 12 has the current state; the handoff log (section 16) keeps dated history, and earlier entries describe their own time.

## 1. Project Overview

Save Web as PDF is a local-first Chrome extension for saving the current webpage as a searchable, selectable-text PDF. It prepares dynamic pages for printing, supports optional element removal before export, and opens the generated document in an extension preview before download.

- Primary users: desktop Google Chrome users who want a clean archival PDF of a webpage.
- Product goals: remain free and open source under MIT, preserve readable page content, avoid screenshot-only output, require no backend or account, and work without Node.js or build tools on the end user's computer.
- Current maturity: released beta. GitHub Releases are published by the maintainer (latest `v0.5.8`); `main` is ahead with the unpublished 0.5.9. Chrome Web Store submission remains maintainer-owned.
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
| Tests/checks | TypeScript typecheck plus Node-based filename, export, localization, popup UI/link, build, and release-package checks |
| Backend/database/auth | None. PDF data is temporarily stored in local IndexedDB; operation state uses `chrome.storage.session`; language/header/footer preferences use `chrome.storage.local` |
| Runtime third-party dependencies | Locally bundled `pdfjs-dist` 6.3.289 (Apache-2.0) and `pdf-lib` 1.17.1 (MIT); development dependencies are `@types/chrome`, `esbuild`, and `typescript` |

Node.js, npm, TypeScript, and esbuild are development/build tools only. A built `dist/` directory or release ZIP must install and run directly in Chrome on a clean Windows or macOS computer without those tools.

## 3. Repository Structure

```text
.
├── manifest.json                 # MV3 manifest and permission declarations
├── src/
│   ├── background/               # Service worker, debugger session, PDF generation
│   ├── page/                     # Page preparation (page-preparer.ts orchestrates; capture-plan, page-scroll,
│   │                             #   viewport-units, horizontal-overflow, feed-capture, content-bounds,
│   │                             #   preparation-support, decorations), capture rules, state restoration
│   ├── editor/                   # Interactive element-removal mode and history
│   ├── popup/                    # Toolbar popup UI and operation controls
│   ├── preview/                  # Local PDF preview and final download
│   └── shared/                   # Messages, types, filename/i18n/storage helpers
├── _locales/                     # Chrome i18n catalogs for 52 locales (list in src/shared/locales.ts)
├── icons/                        # Extension icon sizes referenced by the manifest
├── scripts/                      # Build, test, package, and release verification scripts
├── assets/ and store-assets/     # Project and Chrome Web Store assets
├── README.md                     # Concise user overview
├── DEVELOPMENT.md                # Development installation, build and targeted checks
├── CHROMEWEBSTORE.md             # Store listing, permissions, privacy, and readiness notes
├── PRE_RELEASE_TEST_PLAN.md      # Manual cross-platform and website acceptance plan
├── RELEASING.md                  # Packaging, source backup and publication rules
├── LICENSE                       # MIT license
├── PROJECT_CONTEXT.md            # Primary cross-AI project context
├── AGENTS.md                     # Repository-wide agent instructions
└── CLAUDE.md                     # Claude-specific entry point
```

Generated or local-only directories include `node_modules/`, `dist/`, `release/`, `.pnpm-store/`, and `.agents/`. They are not source of truth and should not be committed.

## 4. Architecture

### Save flow

1. The popup sends a typed runtime message for the active-tab operation.
2. The MV3 service worker validates the sender, maintains per-tab operation state in `chrome.storage.session`, and injects the required page code.
3. The page agent/preparer loads lazy content within an explicit range (feeds stop at a viewport/time limit or when scrolling adds no new text or media), rebuilds lists that dropped or recycled items they had shown, waits for page stability, applies capture-specific rules, freezes unstable viewport-height behavior, and returns the measured document size plus the captured range (`exportHeight`: the DOM-measured end of painted content when more than one viewport of blank follows it).
4. The background debugger session attaches through the Chrome DevTools Protocol and calls `Page.printToPDF` with the captured range split into the fewest equal-height pages (at most 200 inches each), receiving the PDF through a protocol stream. If a single-page print comes out longer than the screen layout, the page is laid out once with a taller viewport, lengths that moved are pinned to their screen values (`PIN_VIEWPORT_SIZES`), and it is printed again; any remaining print-only overflow below the captured range is left out with `pageRanges: "1"`.
5. The PDF generator rechecks prepared/current dimensions using the identical injected DOM helper (CDP content dimensions separately size the paper), validates the resulting page count and restores page state and the debugger connection even on failure or cancellation.
6. The completed PDF and safe filename are written to IndexedDB, and an extension preview tab is opened.
7. The preview consumes the one-time local record. Records marked `optimizeLastPage: false` (every page already ends at the captured range, the normal case since 0.5.9) are shown unchanged. Otherwise, for multi-page PDFs within the resource budget, local PDF.js rendering finds the last page's painted, image, and annotation boundary. If the boundary and page boxes are safe, pdf-lib raises only the last page's lower page-box edge, retaining about 4 mm bottom padding.
8. The rewritten PDF must preserve page count, every earlier page box, final-page text and annotations, expected dimensions, the PDF envelope, and the white-composited rendered top region. Any ambiguity, timeout, limit, parse/write error, or validation mismatch keeps the original valid PDF.
9. The preview embeds the selected original or verified optimized PDF. Download PDF opens the browser's native save dialog (`showSaveFilePicker`) with the sanitized current filename and writes that same PDF blob. Only if that dialog is unavailable does it fall back to `chrome.downloads.download({ saveAs: true })` with the same object URL and filename; a canceled dialog saves nothing and does not fall back.

### Editing flow

The popup can enter an injected editor mode. The user selects page elements to remove and can undo, redo, restore, cancel, or continue to save. Page mutations are tracked so cleanup can restore the original page.

### Capture modes

- `full-page`: general webpage preparation and export.
- `zhihu-answer`: keeps the full question-header context and the target answer while suppressing unrelated page branches and fixed UI.
- `loaded-snapshot`: preserves content already loaded in feed/infinite-scroll pages instead of forcing unbounded scrolling. Generic pages become loaded snapshots when scrolling stops at the growth boundary (initial height + max(2 viewports, 25%)), at the feed range (30 viewports or 12 s of scrolling), or after 5 scroll steps without new items that have text or media.
- Feed segments (`src/page/feed-capture.ts`): while scrolling, items of repeated-child containers near the viewport are copied with their position in the container. A container that removed or recycled at least three items it had shown, spread over more than a viewport, is rebuilt for export: the original is hidden and a copy of it holds the recorded items at their positions (masonry columns kept), each item once (duplicates matched by content signature), placeholders superseded or after the last real item dropped, and reserved gaps over half a viewport closed. Lists that keep their items stay untouched. List candidates (elements with three or more children) are found once and kept current from DOM mutations; lists outside the sampled band are skipped. On a 16,000-element test page, recording 40 scroll samples took about 230 ms, down from about 1,180 ms.

### Data and trust boundaries

- There is no application server, account system, analytics endpoint, advertising SDK, or remote database.
- Operation status is session-scoped in `chrome.storage.session` so it survives service-worker suspension but clears with the browser session.
- Generated PDFs are temporary IndexedDB records in database `save-web-as-pdf`, store `pdfs`, with a 24-hour cleanup horizon. `takePdf` removes a record when the preview consumes it.
- Page URLs are sanitized before use; query strings and fragments are not retained as document metadata.
- Runtime messages and tab identities are validated at extension boundaries.

## 5. Key Technical Decisions

- **Searchable print output, not screenshots.** Chrome's print pipeline preserves text selection, searchability, links, and vector content. No screenshot fallback is used.
- **No print-time shrinking (0.5.9).** If anything in the printed layout reaches past the paper width, Chrome lays the page out up to 1.5 times wider and scales it down, so the content fills only part of the sheet and the rest is blank (Michelin Guide Japan: transform 0.24 × 2.0833 = 0.5 pt per CSS px instead of 0.75, about a third of the sheet blank, in both a full and a half-width window). Preparation therefore freezes width-like properties that use viewport-height units (vh family, vmin, vmax), like the height-like ones, and, when the page is no wider than the viewport on screen, sets `overflow-x: clip` on both the root and the body for the export (on the body alone it moves to the viewport and does not clip). `test:capture-range` checks every fixture PDF for the 0.75 pt per CSS px drawing scale. After printing, the generator also reads that scale from the PDF (`src/background/pdf-scale.ts`). If Chrome still shrank the page, it pins lengths that moved with the viewport (now including widths and horizontal offsets) and prints again. If the page is still shrunk, it tries two overflow steps on the page (`HORIZONTAL_OVERFLOW`). Step 1 takes out of layout what lies entirely beyond the right edge of a box that clips it. Step 2 also narrows, keeping their height, the boxes inside such a clip that still cross the page's right edge. The earlier paint-containment step was dropped: on Chrome 159 it did not help. It keeps the first full-scale print, otherwise restores the page and keeps the original. Every attempt, with descriptions of what reaches past the page width at screen and paper size, goes into the `shrink` field of the preview's `PDF print diagnostics` line.
- **Captured-range page strategy (0.5.9).** The export covers the captured range only: the document height, or the DOM-measured end of painted in-flow content (fixed elements excluded) plus 32 px when more than a viewport of blank follows it; the shortened range is used only when it fits one page. The range is printed on the fewest equal-height pages up to 200 inches, so the last page ends at the range end without pixel trimming. A single-page print that overflows first gets viewport-dependent lengths pinned and is reprinted; remaining print-only overflow is cut at the range end. A multi-page print that gains an extra page from page breaks keeps every page and only then uses the preview's last-page optimization. Previously an overflowing single page fell back to 200-inch sheets whose blank remainder had to be trimmed by pixels; a fixed bottom overlay (cookie banner) drawn at the sheet bottom blocked that trim and left a large blank, the likely cause of the Michelin Guide Japan report.
- **Narrow permissions.** The manifest declares `activeTab`, `scripting`, `debugger`, `downloads`, and `storage`, with no host permissions and no `tabs` permission. Do not broaden permissions without a concrete requirement and updated store justification.
- **Explicit page preparation and restoration.** Dynamic/lazy content is prepared before printing, but all temporary styles and mutations must be recoverable after success, cancellation, or error.
- **Site-specific handling only where justified.** Zhihu answer and feed behavior use targeted capture rules; general logic remains site-independent.
- **Ephemeral service worker.** Durable operation state belongs in Chrome storage rather than service-worker globals.
- **One-time local PDF handoff.** IndexedDB bridges background generation and preview without network transfer or long-lived file retention.
- **Unicode-safe filenames.** Titles and the current preview input are decoded, common mojibake is repaired, normalized to NFC, stripped of Windows-forbidden characters/reserved names, capped at 180 UTF-8 bytes, and given exactly one `.pdf` suffix before the save request.
- **Native save dialog before `chrome.downloads`.** When any other extension (typically a download manager) listens to `downloads.onDeterminingFilename`, Chrome drops the `filename` passed to `downloads.download()`; the most recently installed listener wins even when it suggests nothing, so the Save As dialog shows the blob URL's UUID. An own `onDeterminingFilename` listener (page or service worker) was tested and does not override a later-installed one. The native save dialog takes `suggestedName` directly and bypasses extension filename hooks. Trade-off: files saved this way do not appear in Chrome's download list. `downloads` stays declared for the fallback path.
- **No runtime UI framework; two scoped PDF dependencies.** Plain DOM/CSS and bundled TypeScript remain in use. PDF.js is bundled only for local PDF parsing/rendering and pdf-lib only for last-page box updates. Their license texts ship in `dist/licenses/`; no remote code, Node runtime, optional native canvas package, or additional Chrome permission is included.
- **Conservative final-page shortening (rarely used since 0.5.9).** It runs only when a multi-page print gains an extra page from page breaks (`optimizeLastPage: true`); single-page PDFs and pages that end at the captured range are left unchanged. All eligible inputs are limited to 64 MiB, four million render pixels, a 12-second render timeout within one hard 20-second total budget. The outer worker is terminated on every result/error/timeout/cancel, including synchronous parsing/rewrite work. Empty space is judged per pixel column against that column's colour just above the partly covered bottom edge, so solid page colours (Wikipedia's `#f8f9fa`) and columns stretched to the sheet height in print are trimmable; content touching the bottom strip, gradients (the trimmed band must be flat within 1 level), rotations, nonmatching MediaBox/CropBox values, small savings, and all failed validations preserve the original page.
- **Persistent settings and document metadata.** The supplied gear opens a three-row native-select view, with automatic/manual language and independently optional header/footer. Both default to none. Storage change events update runtime popup/editor/preview localization; native manifest localization still follows Chrome. Export snapshots choices and one local timestamp with UTC offset. Isolated metadata hosts occupy normal document flow before/after the prepared body and enter the common measurement/pagination and final-boundary pipeline. Canonical URL encoding preserves Unicode paths without requiring metadata CJK fonts, strips only query/fragment, and remains clickable. Noto Sans and PDF resources are local and licensed.
- **Popup resource links are explicit and local-first.** Website, support, and GitHub destinations are configured in `src/popup/links.ts` and open only after a user click. `CHROME_WEB_STORE_REVIEW_URL` is intentionally empty until a stable store review URL exists; the visible rating entry remains disabled without navigation or export side effects.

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
- A heuristic scan of the current snapshot and available Git history found no credential/private-key patterns as of 2026-09-21. This is not a substitute for a dedicated secret scanner before making the repository public.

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


### Reusable cloud setup (pending execution)

The 2026-10-08 cloud-handoff request was received in a restricted macOS host, not a Codex cloud checkout. Do not treat its local check results as cloud readiness. Select this GitHub repository in an actual cloud task and re-inspect the checkout before continuing.

- Configure Node.js >=22.13.0 with npm available on PATH; use a supported version satisfying the committed package requirements. No dependency or lockfile migration is needed.
- In the cloud environment setup, run `node --version`, `npm --version`, and `npm ci` from the actual Git repository root. Re-run `npm ci` when the lockfile changes or the dependency cache is absent.
- Setup must be able to reach GitHub for source and the package registry referenced by `package-lock.json` (currently `registry.npmjs.org`). Check DNS, HTTPS and repository authorization rather than changing dependencies when access fails. Never put credentials in the repository.
- Run `npm run check` in that environment and confirm `package.json` and `package-lock.json` remain unchanged. The check script performs typecheck, filename/export/i18n/popup checks, and the browser production build; it does not perform installed-extension acceptance.
- PDF integration additionally requires a Chrome/Chromium executable, a writable temporary profile, permission to listen on loopback, and access to Chrome's local debugging port. Set `CHROME_PATH` to the installed executable when needed, then run `npm run test:pdf-integration`. The existing Linux default is `google-chrome`; root containers or restricted sandboxes may not support the existing Chrome launch. Record unsupported conditions instead of weakening the sandbox or modifying product code.
- Before switching machines, commit/push meaningful verified work using the established branch/PR workflow. A remote backup does not update another local checkout automatically. If work exists only on a different Mac checkout, supply its committed branch or patch plus untracked source files; this session cannot certify those unseen changes.
- For future requested acceptance, provide a version/commit-identified downloadable test ZIP (not a public Release), installation steps, and a brief full-save/edit-save, searchable-text, filename, preview/download and long-page checklist. Preserve the release-approval policy.

## 10. Build and Packaging

```bash
npm run typecheck       # TypeScript only
npm run test:filename   # Filename encoding and cross-platform safety
npm run test:export     # Print planning and export behavior
npm run test:i18n       # Catalog shape, fallback, and localization integrity
npm run test:popup      # Popup resources, links, review configuration, and layout contracts
npm run build           # Bundle browser entry points and copy runtime assets
npm run check           # Typecheck + focused tests + build validation
npm run package         # Clean, test, build, validate, and create the release ZIP
npm run verify:release  # Validate an existing release artifact
```

- `dist/` is the unpacked Chrome extension and has `manifest.json` at its root.
- The release artifact is `release/save-web-as-pdf-vX.X.X.zip`.
- The package validator rejects common repository/development debris, including `.git`, `node_modules`, source TypeScript/maps, macOS/Windows metadata, and local-path or localhost leakage.
- Run `npm run check` before `npm run package`; packaging includes focused tests but is not a replacement for an explicit typecheck unless the script is updated.
- A release candidate is not complete until the ZIP is installed and exercised on clean Windows and macOS systems without Node.js or other development tools.

## 11. Deployment and Distribution

- There is no backend or website deployment pipeline in this repository.
- Development builds are loaded unpacked from `dist/`.
- Public distribution is intended through the Chrome Web Store and GitHub Releases.
- `CHROMEWEBSTORE.md` is the store-submission source for listing copy, permission justifications, privacy disclosures, assets, and readiness checks.
- The selected public privacy-policy URL is `https://miengieh.com/save-web-as-pdf/privacy/`. It returned HTTP 200 without sign-in on 2026-10-01 and its content matched the current local processing, permissions, retention, external-link, and support-email behavior. Developer Dashboard entry is tracked separately and remains with the maintainer.
- No automated CI/CD or store-publishing workflow was found. Exact production signing/upload steps remain manual unless a future reviewed workflow is added.
- GitHub tags and Releases are release events, not routine backup steps. Create them only after the user explicitly approves that version for release.

## 12. Current Development Status

### Published

- GitHub Releases are created by the maintainer; coding sessions are refused tag pushes and Release creation (HTTP 403) and hand those steps over with exact text.
- Latest published release: `v0.5.8` (0.5.6 native save dialog, 0.5.7 per-column last-page trimming, 0.5.8 store summary and review link). Older tags include `v0.3.1`, `v0.4.1`, `v0.4.2`, `v0.5.1` and `v0.5.5`.
- The retired `fix/pdf-height-settings` branch was deleted by the maintainer; `main` is the only branch.

### On `main`, not yet published (0.5.9)

- 52 interface languages with right-to-left support for Arabic, Hebrew and Persian, and runtime catalog loading (section 5).
- Captured-range export: equal-height pages ending at the captured range, viewport-length pinning when a print is longer than the screen layout, and a DOM-measured cut of long blank tails (section 5).
- Bounded feed capture with rebuilt lists for feeds that drop or recycle items (section 4).
- Cleanup after the 2026-12-10 review: two unused messages removed (71 keys per catalog), catalogs formatted alike, the "too wide" error aligned in eight older catalogs, unused exports removed.
- `README.md` and `CHROMEWEBSTORE.md` were updated to 52 interface languages after the maintainer published `v0.5.9` on 2026-12-13.
- Verified with `npm run check`, `test:page-layout`, `test:pdf-integration`, `test:extension-runtime`, `test:capture-range`, `npm run package` and `verify:release` in Chrome 158 on Linux.

### Next recommended steps

1. The maintainer tests the 0.5.9 ZIP, especially the Michelin Guide Japan page that showed the bottom blank, X/Instagram/Weibo feeds, and a right-to-left language.
2. After acceptance and the maintainer's approval: publish `v0.5.9`, then update the README features line (52 interface languages) and the store listing text.
3. Done after the 2026-12-10 review (maintainer-approved, 2026-12-11): CI workflow; dead single-page flag removed; `page-preparer.ts` split; feed list candidates tracked incrementally; the last-page optimizer kept (it still serves the rare extra-page cases) but PDF.js CMaps, standard fonts and the test-only `vendor/pdf.worker.min.js` are no longer shipped (release ZIP 3.1 MB to 1.2 MB, 263 to 77 files). Still open: moving popup tests out of `scripts/test-last-page-integration.mjs`.
4. Before a separately approved Chrome Web Store submission, refresh the store screenshot (it shows 0.5.1) and the settings disclosures.

## 13. Known Issues and Technical Debt

- **Fixed elements anchored to the bottom:** they still print at the bottom of each sheet (covering the end of a single-page export, as on screen). Since 0.5.9 they no longer cause a blank remainder, because pages end at the captured range. Hiding them remains a maintainer decision.
- **Feed capture limits (0.5.9):** item copies are static (canvas pixels, video frames and script state are not copied); a feed whose list container itself is replaced while scrolling is captured only from the replacement on; skeleton boxes already present in an append-only list stay in the export. Real X, Instagram and Weibo pages were not tested (they need sign-in and are unreachable from the development container); only synthetic fixtures and a real non-feed page (Michelin Guide Japan, no false feed detection, content end equal to document height) were checked.
- **Print-only overflow is cut at the range end:** if pinning finds nothing and a single-page print still overflows, content that printing alone pushes below the captured range is not exported. Earlier versions exported it on 200-inch sheets with a large blank instead.
- **0.5.2 compatibility/deadline findings resolved in the 0.5.3 candidate:** the prior modern PDF.js build failed a missing-`Promise.withResolvers` probe and initialized outside the fallback `try`. Legacy initializes bundled core-js before PDF API use; actual Chrome 120 additionally reproduced `TypeError: ... is not async iterable`, resolved by a local feature-detected ReadableStream iterator in the optimization context. Actual Chrome 120 controlled PDF tests establish a narrower project baseline than upstream's advertised Chrome 125+ legacy support; they do not establish every site or OS. Dependency versions and manifest minimum are unchanged.
- **Deadline scope:** the prior 20-second loop-boundary budget was cooperative only. The new client deadline starts before worker construction and terminates its complete parser/render/scan/rewrite/validation context; no nested parsing worker is created. Timeout keeps the original PDF with a visible notice; user cancellation creates no object URL. The budget is for optional optimization, not Chrome printing or webpage preparation.
- **Conservative limitations:** gradients/full-page backgrounds, unusual boxes/rotation, unsupported nonidentity transfer filters, resource limits and failed validation keep the complete original with diagnostics. Worker raster detection does not rewrite body text/images. Full image extents and annotations are included even for soft masks.
- There is now a controlled real-Chrome PDF/settings/lifecycle suite, but it does not replace installed full-flow, manual website and OS acceptance.
- There is no CI workflow enforcing typecheck, focused tests, packaging validation, or secret scanning on pushes.
- The public privacy-policy URL is selected and verified; Developer Dashboard entry remains maintainer-owned.
- The 640×400 store screenshot is a real capture from the installed 0.5.1 build. Future UI changes must refresh it before store submission.
- Actual VoiceOver announcement and a reliable navigation/tab-close interruption test were not completed in the current automation environment. Docked DevTools did not reproduce a debugger conflict because the tested Chrome build allowed the export to complete.
- Chrome printing remains sensitive to cross-origin stylesheet access, canvas/media content, virtualized lists, viewport-dependent layouts, lazy resources, and site DOM changes.
- The editor's pointer-driven selection needs continued keyboard/accessibility review.
- Local-only prompt/analysis Markdown files must be reviewed intentionally before any future commit; do not assume they belong in the public repository.
- Version on `main`: `0.5.9` (unpublished). Latest published GitHub Release: `v0.5.8`. Chrome Web Store publication has not been performed by the agent.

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

- **Public descriptions follow published releases (maintainer, 2026-12-10).** `README.md` (the GitHub homepage) and the listing text in `CHROMEWEBSTORE.md` describe the latest published GitHub Release, not unreleased work on `main`. Change them only after the maintainer confirms, normally when they publish the release that ships the change. The 52-language text was applied after `v0.5.9` was published on 2026-12-13.

- Treat this file as the primary cross-session context. Read it before planning substantive work.
- Verify statements against repository files and current Git state. Label unknowns; never invent infrastructure, commands, credentials, or historical rationale.
- Follow `AGENTS.md`; Claude-based tools must also read `CLAUDE.md`.
- In a ChatGPT project mirror, treat `sources/` as read-only synchronized reference material.
- Stay within requested scope. Do not modify business logic during audits, documentation-only tasks, or diagnosis-only tasks.
- For Chrome extension changes, protect MV3 compatibility, declared-permission minimality, service-worker ephemerality, CSP constraints, cleanup invariants, localization parity, and browser-only runtime compatibility.
- Never add remote code execution, runtime-loaded scripts, telemetry, data transmission, or broader permissions without explicit approval and corresponding privacy/store documentation.
- Inspect generated bundles for Node-only runtime dependencies and local-path leakage before release.
- Report tests actually run and their results; do not claim manual browser or cross-platform coverage that was not performed.
- At handoff, summarize changed files, validation, Git status, remaining risks, and the safest next action. Update the handoff log below when the information will help the next session.

## 16. Handoff Log

### 2026-12-11 — Claude (review items 13, 2, 10, 11, 1)

- 13: `.github/workflows/ci.yml` runs `npm run check`, all four browser suites, packaging and release verification on pushes and pull requests to `main`, with read-only permissions. The first run passed on GitHub's Ubuntu runner.
- 2: removed the always-false `optimizeSinglePage` flag.
- 10: `page-preparer.ts` (882 lines) split into `capture-plan`, `page-scroll`, `viewport-units`, `horizontal-overflow` and `preparation-support`; code moved unchanged. Every former function exists exactly once.
- 11: feed recording keeps list candidates current from DOM mutations and skips lists outside the sampled band. On a 16,000-element page, 40 samples took 0.23 s instead of 1.18 s.
- 1 (the maintainer chose to keep the optimizer and remove unused files): Chrome's PDFs embed subset fonts with Identity-H, so PDF.js needs no CMaps or standard font data. The last-page tests pass without them. The vendor PDF.js worker was used only by tests, which now build it themselves.
- All suites, package and verification pass.

### 2026-12-11 — Claude (Michelin bottom blank confirmed fixed by the maintainer)

- Maintainer retest on Chrome 159 (Windows, 175%): the bottom blank is gone and the cards match the browser width. In the diagnostics, the first print came out shrunk (0.5 pt per CSS px). Pinning found nothing to pin. Step 1 removed 50 off-screen carousel slides, so nothing reached past the page any more. The retry came back at full scale on two pages; with the 0.1 in padding it fitted one page (paper 10,011 px for a 10,002 px document), with no clipping.
- Cost and limits: an affected page is printed about four times (about 2 s each for this page). Only overflow to the right is handled, so right-to-left carousels that overflow to the left are not covered.

### 2026-12-11 — Claude (Michelin: step 1 restores full scale on Chrome 159)

- Maintainer diagnostics with the reworked steps: step 1 removed 50 slides lying outside their carousels. Nothing reached past the page any more, and the print came back at full scale (0.75 pt per CSS px). That confirms the cause: Chrome 159 counts carousel content clipped by `overflow: hidden`, and the Michelin page has nothing unusual beyond its Swiper carousels holding many off-screen cards. The full-scale print ran onto a second page, though, and the code then required the original page count, so it discarded the fix and kept the shrunk PDF.
- Now a full-scale retry is accepted like a first print: one page if it fits with the usual paddings. Otherwise, if the pages after the first draw no text or image (checked in the PDF, `pdfFirstPageHasMarks`), only the first page, which holds the captured range, is kept. Otherwise every page is kept at full scale and the preview fits the last one. Awaiting the maintainer's retest; the `pages` field of each step shows the page count.

### 2026-12-10 — Claude (Michelin: Chrome 159 counts clipped carousel content)

- The maintainer's diagnostics from Chrome 159: the first print was shrunk (0.5 pt per CSS px). Pinning (2 lengths), paint containment on 36 clipping boxes, and the first "remove what lies right of a clip" step (0 changes, because it never entered a flex row as wide as its container) all still printed at 0.5. What reaches past the 2180 px page at screen and paper size is only content inside clipping boxes: Swiper slides and their cards, up to 3572 px. So Chrome 159 counts overflow that `overflow: hidden` clips when deciding to shrink; Chrome 158 here does not.
- The overflow steps were reworked (section 5): they now enter overflowing children that are no wider than their container, and step 2 narrows edge cards to the page while keeping their height. Fixture `clipped-carousels.html` (a centred carousel and a carousel running past the page edge) checks the steps directly: step 1 removed 56 boxes lying outside their clip; step 2 left nothing past the page edge; the page height and the restored page were unchanged. The print-scale effect can only be confirmed on Chrome 159; awaiting the maintainer's retest.

### 2026-12-10 — Claude (Michelin: root/body clip did not help on Chrome 159; shrink detection and retries)

- The maintainer's retest PDF (Chrome 159 on Windows) is unchanged: drawn at 0.5 pt per CSS px, layout 3272 × 15004 for a 2181 × 10003 sheet. On that Chrome, the overflow that triggers shrinking is outside what the root/body clip covers, or Chrome 159 counts horizontal overflow that `overflow: hidden` clips (Chrome 158 here does not). It could not be reproduced here: Chrome 159 cannot be downloaded from the container.
- Added: PDF drawing-scale check after printing, viewport-length pinning extended to horizontal lengths, and two overflow steps, with diagnostics (section 5). Fixture `absolute-viewport-left.html` (a box positioned by viewport-height units from a cross-origin sheet, outside the body clip) reproduces a 1.5 shrink on Chrome 158; the export detects it and pinning restores full scale. Not verified on the real Michelin page; awaiting the maintainer's `PDF print diagnostics` line (`shrink` field).

### 2026-12-10 — Claude (Michelin bottom blank: Chrome shrank the printed page)

- Maintainer report on 0.5.9: `https://guide.michelin.com/jp/ja` still ended with about a third of the single page blank (Windows, 4K at 175%, Chrome zoom 100%, window 2180 CSS px wide). The preview diagnostics showed correct measurements: document and sheet 2180 × 10001 CSS px, one page, no clipping, Chrome's and the page's viewport widths equal.
- The two PDFs the maintainer supplied (full and half window) both draw at 0.5 pt per CSS px instead of 0.75: Chrome laid the page out 1.5 times wider and scaled it to the paper, its maximum shrink (reproduced: any content 1.5 times wider than the paper gives exactly the same 2.0833 transform). The screen layout is clipped (Swiper rows hidden by `overflow: hidden`, `scrollWidth` equal to the viewport); which element widens the printed layout on the maintainer's Chrome was not identified, and Swiper markup did not reproduce it in Chrome 158 headless. A width in viewport-height units reproduces the same 1.5 shrink and blank third.
- Fix in section 5 (no print-time shrinking). Fixtures `viewport-height-width.html` (frozen width) and the cross-origin fixture with a `40vh` ribbon (clip, confirmed by disabling the clip: the PDF drew at 0.563 pt per CSS px) cover both paths. All suites pass. Real Michelin export awaits the maintainer's retest.

### 2026-12-10 — Claude (review cleanup items 3, 5, 6, 7, 8, 9)

- Approved by the maintainer from the 2026-12-10 review: removed `popupSubtitle` and `loadingPreview` from all catalogs; formatted all 52 catalogs as two-space JSON; aligned `errorWebpageTooLarge` with English in de, it, es, pt_BR, pt_PT, fr, ja and ko (they still described a one-page length limit); removed a generated non-English layer id from `icons/popup-brand.svg`; removed the unused `getPdf` and the export keyword from internal-only values; rewrote the stale parts of this file (header, section 12, outdated section 13 items).
- Validation for the code and catalog changes: `npm run check`, `test:page-layout`, `test:pdf-integration`, `test:extension-runtime`, `test:capture-range`, `npm run package`, `verify:release` (263 files) pass. Not yet decided: retiring the last-page optimizer, splitting the preparer, lighter feed recording, CI.

### 2026-12-10 — Claude (0.5.9: 52 interface languages, captured-range export, bounded feed capture)

- **Languages:** 41 catalogs added (ru, uk, ar, he, hi, bn, id, ms, vi, th, tr, pl, nl, sv, da, no, fi, el, cs, hu, ro, bg, hr, sr [Cyrillic], sk, sl, et, lv, lt, ca, fil, sw, fa, am, mr, gu, ta, te, kn, ml, es-419); 52 total, 73 keys each, every description ≤132 characters. Matching, runtime catalog loading, `GET_CATALOG` and right-to-left rules are in section 5. Script bundles no longer embed every catalog (83–92 KB down to 11–26 KB). Machine-assisted translations have not been reviewed by native speakers.
- **Bottom blank (Michelin Guide Japan report):** in the maintainer's browser the real page measured document height 9311 px with painted content ending at 9311 px after preparation; capture was correct. Printing could not be run on the real site from the coding session. Fixtures showed the mechanism: a print longer than the screen layout (cross-origin `100vh` box) fell back to 200-inch sheets with a blank remainder that pixel trimming cannot remove when a fixed bottom overlay is drawn there. Fix in section 5 (captured range, equal pages, viewport pinning). No site rule and no pixel cropping were added.
- **Feeds:** bounded capture and segment preservation in section 4; stop reasons `no-new-content` and `capture-limit` added.
- **Validation:** `npm run check`; `test:page-layout`, `test:pdf-integration` (popup catalog mock and tail bound updated for equal pages), `test:extension-runtime`, and the new `test:capture-range` (10 fixtures) pass in Chrome 158. Real-Chrome audit of all 52 popups (no overflow; `lang`/`dir`), automatic matching with `--lang` (en-GB→en, es-419→es-419, es→es, zh-TW, zh-CN, pt-PT, ar/he/fa→rtl, nb→no, fil, sr, ur→en), and the right-to-left editor flow (toolbar host `dir=rtl`; page keeps no `dir`, computed ltr, own `lang`).
- **Not tested:** real X, Instagram and Weibo feeds; a real Michelin print; Windows/macOS installed runs.

### 2026-12-09 — Claude (README features and installation)

- The GitHub homepage text is `README.md`. Its Features and Install sections were replaced with the maintainer's wording: a feature summary plus how-to and local-processing paragraphs, and installation from the Chrome Web Store (`https://chromewebstore.google.com/detail/save-web-as-pdf/neaeibjfjpefgmibldnnalpnlhmbmamp`, listing confirmed) or from GitHub Releases. The outdated statement that the extension is not in the Chrome Web Store is gone; `CHROMEWEBSTORE.md`'s status line now records the 0.5.7 store publication. At the maintainer's request the README Use section, which repeated the new Features how-to paragraph, was then removed (its gear-icon settings note went with it; the settings themselves are described in Features). `npm run check` passes.

### 2026-12-09 — Claude (Chrome Web Store review link; summary text pending)

- The extension is published on the Chrome Web Store (ID `neaeibjfjpefgmibldnnalpnlhmbmamp`, listing confirmed as Save Web as PDF 0.5.7 by miengieh.com). `CHROME_WEB_STORE_REVIEW_URL` in `src/popup/links.ts` now points to `https://chromewebstore.google.com/detail/neaeibjfjpefgmibldnnalpnlhmbmamp/reviews/my-review`; the popup's Rate this extension link is enabled by the existing `https:`-only `safeExternalUrl` path and opens in a new tab with `noopener noreferrer`. `scripts/test-popup.mjs` asserts the URL. Validation: `npm run check`, `test:extension-runtime`, and a Chrome 158 popup probe (link enabled, correct href).
- The maintainer's first summary text was 137 characters (Chrome limits `description` to 132); the maintainer chose the 131-character version "A free, open-source Chrome extension that saves web pages as searchable PDFs, preserving layout, images, and links where supported." It is now `extensionDescription` in all 11 locale catalogs (translations 54–132 characters; German, Spanish, French, Italian and both Portuguese variants omit "Chrome" to fit, French uses "libre et gratuite"). `scripts/test-i18n.mjs` now fails any locale description over 132 characters or containing markup (negative test confirmed). `CHROMEWEBSTORE.md` short description updated. Version 0.5.8 prepared for the maintainer's GitHub Release and store update. Validation: `npm run check`, `test:extension-runtime`, `test:pdf-integration`, `test:page-layout`, `npm run package` and `verify:release` (222 files) pass. Package checks on the ZIP: MV3, permissions unchanged from 0.5.7 (`activeTab`, `scripting`, `debugger`, `downloads`, `storage`, no host permissions), all locale descriptions ≤132, no remote script, `eval` or `new Function`, no source maps or hidden files; the unzipped package loaded in Chrome 158 with the new summary (en 131 characters, zh-CN) and an enabled review link. ZIP `save-web-as-pdf-v0.5.8.zip`, 3,111,568 bytes, SHA-256 `d14088c2d60fadf15080211f6574a9b87555683e75a18c017fdca103e1e4536b`.

### 2026-12-08 — Claude (stale Claude contributor, identity and language rules)

- **Contributors evidence:** all 38 commits on `main` are authored and committed by the maintainer's account identities (`MZ` / `MINGJIE ZHU` with the `zhu-mingjie` noreply address, one early local-email commit, one GitHub web commit); no AI author, committer or trailer. The REST contributors API and `stats/contributors` list only `zhu-mingjie`. The logged-out repository homepage sidebar still lists `zhu-mingjie` and `claude` five days after the 2026-12-03 force push, even after the maintainer's 2026-12-07 push. The replaced commit `79c8236` (author `claude`) is unreachable from every ref but still served by GitHub.
- **Assessment:** no further repository change can clear this safely: history is already clean, and rewriting it again would not touch GitHub's sidebar record. Lowest-risk path: the maintainer asks GitHub Support to recompute the sidebar contributors and garbage-collect the unreachable commit. A temporary default-branch switch is a community workaround; it changes a repository setting, briefly affects visitors and clones, needs a temporary branch (exception to the main-only rule) and is not guaranteed, so it was only offered to the maintainer, not performed.
- **Rules clarified by the maintainer:** commits and publications use the maintainer's connected GitHub account identity (currently `MZ <87956359+zhu-mingjie@users.noreply.github.com>`), not a fixed personal name and never an AI identity. Everything in the GitHub repository is written in English, except locale catalogs, language names and non-Latin test data; the Chinese GitHub operations and safety section of `AGENTS.md` was translated to English and the two Chinese examples in this log were described in English.

### 2026-12-03 — Claude (0.5.7 release approval, branch policy)

- Maintainer reported 0.5.7 tested OK and approved the GitHub Release; source was already on `main` at `011c006`. Release checks run: `npm run verify:release` OK (222 files), ZIP has `manifest.json` at its root, no source maps or Node-only API use; the ZIP is byte-identical to the tested one (SHA-256 `a43ea98c760c5be2c56d06063210ff1643c77e1cddbb5e1dd5cf8ad5b981138f`).
- Refused by the session's policy, not retried: `git push` of tag `v0.5.7` (HTTP 403), creating even a draft Release through the API ("Creating, editing, or deleting releases is not permitted for this session type"), and deleting remote `fix/pdf-height-settings` (HTTP 403). The local tag was removed; no remote tag, Release or branch change happened. Release notes were handed to the maintainer, following the new What's new placement rule.
- New branch policy recorded in section 12, section 14 and `AGENTS.md`: `main` only unless the maintainer confirms an exception.

### 2026-12-03 — Claude (0.5.7 last-page trimming on coloured page backgrounds)

- **Report:** Wikipedia articles (the English and Chinese articles on Warren Buffett) kept a large blank area at the end of the PDF, while many other sites were trimmed correctly.
- **Root cause:** Vector 2022 paints `body { background: #f8f9fa }` (html transparent) across the whole printed sheet. The old detector accepted the bottom strip as "white" at ≥248 per channel but then counted only ≥252 as empty, so every background pixel became content and the result was `no-safe-space-to-trim`. Affects both the multi-page last page (en, 29,339 px tall) and the maximum-height fallback page (zh; the maintainer's screenshot is a ~7.4:1 single sheet, i.e. a 200-inch sheet on a ~2,600 CSS px window). Screen measurements in the built-in browser (1024/1600/2600 px) showed correct document heights and no horizontal overflow, so page measurement and print planning are not the cause.
- **Fix (generic, no domain rule):** `src/preview/last-page-processor.ts` treats each pixel column's colour on the last fully covered row as that column's background (the bottom raster row is a partly covered sheet edge, invisible on white but lighter on colour). The bottom strip must be uniform per column, the scan moves up to the first deviating row, and the band to be trimmed must be flat (≤1 level) so gradients stay unchanged. Existing post-write validation is unchanged.
- **Tests:** `export-regression.html` gains `background=solid` (transparent html, `#f8f9fa` body, white 640 px column, html/body height:100%) and `background=columns` (side column with `bottom:0` stretched to the sheet). New cases: two-page solid → 14,400 pt to 239.8 pt; fallback single page solid and stretched column → 9,015.1 pt; the gradient case stays unchanged; all earlier cases keep their previous heights. The harness oracle uses the same per-column background definition. Before the fix the two-page solid case reproduced `no-safe-space-to-trim`.
- **Validation actually run (Linux container, Chrome 158 for Testing):** `npm run check`, `test:pdf-integration`, `test:page-layout` and `test:extension-runtime` pass. Wikipedia itself is not reachable from the container; the real pages were inspected only through the maintainer's built-in browser (DOM/CSS), not exported. Windows acceptance of 0.5.6/0.5.7 is pending.
- **Delivery:** test ZIP `save-web-as-pdf-v0.5.7.zip`, 3,108,646 bytes, SHA-256 `a43ea98c760c5be2c56d06063210ff1643c77e1cddbb5e1dd5cf8ad5b981138f`, built by `npm run package` (package validation passed).
- **Remaining limitation:** bottom-anchored fixed interface (see section 13).
- **Boundaries:** test ZIP only; no tag, GitHub Release or store submission.

### 2026-12-03 — Claude (0.5.6 save-dialog filename fix, release-note rule)

- **Reports:** maintainer confirms the Windows page-height fix works. On Windows, the preview's Filename field showed the page title, but the Save As dialog opened by Download PDF proposed a UUID name (`66369132-….pdf`). Asked why `main` and `fix/pdf-height-settings` both exist. Changed the release-note rule.
- **Root cause (reproduced):** Chrome 158 for Testing with the unpacked extension plus a stand-in extension whose service worker listens to `downloads.onDeterminingFilename` (either calling `suggest()` with nothing or echoing the tentative name). `downloads.download({ filename })` then saved `<blob-uuid>.pdf`; without the stand-in the title name was kept. An own listener in the preview page never received the event; one in the service worker received it and suggested the title, but the later-installed stand-in still won. `<a download>` and the native save dialog both kept the name.
- **Fix:** `src/preview/preview.ts` saves through `showSaveFilePicker` (suggestedName = sanitized current input, `startIn: "downloads"`, PDF type filter) and writes the preview blob; `chrome.downloads.download({ saveAs: true })` remains only as fallback when the dialog is unavailable. `scripts/test-filename.mjs` source assertions updated for both paths. Version bumped to 0.5.6 for the test ZIP. `CHROMEWEBSTORE.md` downloads justification updated.
- **Validation actually run (Linux container, Chrome 158 for Testing):** `npm run check` passes; `test:extension-runtime` passes. Headful Chrome on Xvfb, driven with xdotool: with no stand-in, the soft stand-in and the echoing stand-in, the native dialog pre-filled the Chinese Wikipedia page-title filename (Chinese characters with a full-width comma), Enter saved a valid PDF under exactly that name, and the downloads fallback was not called; Escape saved nothing, showed no error and did not fall back. Not run: Windows, macOS, the maintainer's actual download-manager extension, `test:pdf-integration`/`test:page-layout` (PDF generation untouched). Container note: Chrome on Linux rejects non-ASCII download filenames as `Invalid filename` when the process locale is not UTF-8; run browser tests with `LANG=C.UTF-8`.
- **Branches:** explained that `fix/pdf-height-settings` came from the 2026-10-09 session preserving an unpushed local docs commit, and that `main` has since been fast-forwarded to the same commit. Offered to delete the remote development branch; not deleted without explicit authorization. This work is pushed to both refs as the same commit.
- **Release-note rule (supersedes the 2026-10-10 rule):** from the first Release after v0.5.5, `Fixed various issues and improved the user experience.` is the last bullet of `What's new`, not the last line of the whole description; recorded in `RELEASING.md`. The published v0.5.5 notes are unchanged.
- **Delivery:** test ZIP `save-web-as-pdf-v0.5.6.zip`, 3,108,447 bytes, SHA-256 `0a63d78432c1fa30c00c78dff720158f9f8c981b28d6c6c0fe5c61127deaf722`, built by `npm run package` (package validation passed); the stand-in end-to-end runs were repeated on this packaged build.
- **Boundaries:** test ZIP only; no tag, GitHub Release or store submission.
- **Commit identity:** the maintainer does not want Claude among GitHub contributors. This commit was first pushed as `79c8236` with Claude as author plus AI trailers; with the maintainer's authorization it was replaced (same tree) by a commit authored as the maintainer, force-pushed with lease to `main` and `fix/pdf-height-settings`. The rule is now in `CLAUDE.md`, `AGENTS.md` and section 14.
- **Contributors follow-up:** after the force push, the Contributors page and the REST contributors API showed only the maintainer, while the cached homepage sidebar still listed Claude. GitHub documents about 24 hours for contributor displays to refresh after history rewrites; a later normal commit to `main` usually also refreshes it. The maintainer chose to wait; if it persists after a normal commit, ask GitHub Support to clear the cache. At the maintainer's request the commit-identity rule was extended to every future change (no GitHub API/web commits from AI accounts, mandatory pre-push identity check).

### 2026-10-10 — Codex (GitHub automation and safety rules)

- Added the maintainer-supplied GitHub operation/safety section to repository-root `AGENTS.md`, preserving existing instructions and consolidating the overlapping destructive-operation rule. Prefer local Git evidence; avoid redundant polling and unrelated bulk operations; serialize large API mutation batches with at least one second between consecutive requests, honor confirmed rate-limit responses, and never evade limits. Repository deletion, remote branch deletion, force push/history rewriting and permissions/security changes require explicit authorization.
- Normal editing, tests, task-related commits/pushes/PRs remain available without additional approval or artificial waits. Existing tag/Release/store authorization rules remain in force. Documentation-only change; formatting, supplied-section completeness and scope checked, with no runtime tests required. The synchronized project mirror and references are untouched.

### 2026-10-10 — Codex (concise README and development-document migration)

- **Scope/baseline:** documentation only, based on the maintainer's supplied English draft; no runtime, dependency, version, tag, Release or store change. Actual clone `repositories/save-web-as-pdf/` was clean on `fix/pdf-height-settings` at `a30151a`; after fetch, HEAD, origin/main and the remote development branch matched. The synchronized project mirror remains untouched.
- **Fact check:** manifest/package are 0.5.5, minimum Chrome 120; English control labels and 11 catalogs match the draft. Live GitHub latest-release API confirms public v0.5.5 and its packaged ZIP/checksum. Store records still report no submission and the rating URL remains empty; no authenticated Developer Dashboard evidence is available. The public privacy URL returns HTTP 200; its previously recorded persistent-preferences update remains pending. No new store acceptance is claimed. Contributor wording credits the PR #1 suggestion, not a merge.
- **Migration:** README follows the supplied structure and uses `releases/latest` with explicit packaged-ZIP installation. `DEVELOPMENT.md` contains development setup/build/checks and runtime constraints; this context retains technical/settings/compatibility details; `PRE_RELEASE_TEST_PLAN.md` retains historical evidence and gains the package acceptance procedure; `RELEASING.md` gains exact packaging commands and artifact requirements while preserving approval, source-backup and English release-note rules. No duplicate uploaded draft or collapsed long development section is added to the homepage.
- **Validation:** documentation structure, relative links, external destinations, code/manifest/script consistency and documentation-only diff are checked for this task. No build, PDF, installed-browser or OS matrix is rerun; pending manual acceptance remains unchanged. Commit/push these scoped documents to the development branch and main by normal fast-forward to update the GitHub homepage, with no force push.

### 2026-10-10 — Codex (0.5.5 published with explicit authorization)

- **Authorization change:** after being unable to open the draft link, the maintainer explicitly requested direct publication. This supersedes the earlier reserved-button restriction for this Release only; future publications still require their own explicit authorization.
- **Result:** published existing Release id `408097678` as [v0.5.5](https://github.com/zhu-mingjie/save-web-as-pdf/releases/tag/v0.5.5) on 2026-10-10 at 00:23:31 Asia/Singapore. API confirms `draft=false`, latest release is v0.5.5, and the single ZIP retains SHA-256 `04a3bc4235bda48252a184c7d4a3e16527e6a3ca9d6ef5cdab1f969827cfd7e1`, size 3,108,175 bytes. No rebuild/runtime change or new acceptance result.
- **Notes:** contributor credit, PR #1 discussion link and the exact English bug-fix closing sentence are preserved. README now links to the public Release rather than describing it as an unpublished candidate. Store status remains separate.
- **Branch protection question:** explained GitHub's unprotected-main advisory and optional Dismiss action. No branch protection, permissions or repository rules were changed; the request was explanatory.

### 2026-10-10 — Codex (0.5.5 GitHub draft and homepage preparation)

- **Authorization:** the maintainer requests a 0.5.5 GitHub Release draft with installation ZIP and English description, reserves the final Publish release button, and authorizes updating the GitHub homepage feature list. This supersedes the previous test-ZIP-only limit for draft preparation, not public publication or store submission.
- **Content:** homepage and Release acknowledge the optional webpage source URL/save-time footer and thank @xuanzhaogao, linking to PR #1. The PR was inspected and is open; no merge of its separate implementation is requested or performed. Release notes also cover settings and final-page height improvements since v0.5.1.
- **Persistent writing rule:** for future Releases that include bug fixes, end the entire English Release description with exactly: `Fixed various issues and improved the user experience.` Recorded in `RELEASING.md`; do not append installation, checksums or other sections afterward.
- **Source/artifact:** draft targets the actual verified code commit `f363fbc73bab87a348fbac248fc6826fb7acfdb3`; upload the existing `save-web-as-pdf-v0.5.5.zip` without rebuilding. SHA-256 is `04a3bc4235bda48252a184c7d4a3e16527e6a3ca9d6ef5cdab1f969827cfd7e1`, 3,108,175 bytes. Documentation-only edits do not change the delivered runtime. Synchronize the already verified development history plus these docs to main by a normal fast-forward push; no force push/reset or unrelated PR merge.
- **Verified draft:** GitHub Release id `408097678`, [draft page](https://github.com/zhu-mingjie/save-web-as-pdf/releases/tag/untagged-56824f6965d191a72665); API confirms `draft=true`, full target SHA, exact English final sentence and ZIP filename/size/SHA-256. No public tag was manually created. Homepage wording and workflow documents were checked; prior runtime tests were not repeated for documentation-only work.
- **Publication boundaries:** latest public Release remains v0.5.1 until the maintainer publishes the draft. Exact live-Wikipedia/Windows acceptance limitations from the previous handoff remain recorded; no new browser or cross-platform result is inferred from Release preparation. Chrome Web Store and website privacy/screenshot work are not part of this request.

### 2026-10-10 — Codex (0.5.5 Wikipedia-reported layout/metadata fix)

- **Report and limits:** the maintainer reports that most sites export metadata normally, but several Wikipedia pages reject with `errorLayoutChanged`. Exact URLs, selected metadata combination and browser build were requested but have not yet been supplied. Direct access to a representative Wikipedia page timed out in this environment; the resulting Chrome error page is not a Wikipedia test. No live-site pass or Windows pass is claimed.
- **Confirmed defects:** preparation measured maxima of DOM scroll/offset boxes but generation compared them against CDP's content size. These are not interchangeable for CSS scaling/clipped bodies. The previous source at `15a75a2` reproduces the same false error on a stable scaled-root fixture. Wikimedia's official Vector and legacy `normalize.less` also declare `html, body { height: 100%; }` (see [official source](https://github.com/wikimedia/mediawiki-skins-Vector/blob/master/resources/skins.vector.styles/normalize.less)). With metadata siblings, Chrome resolves this percentage height against PDF sheets, adding unnecessary pages. The previous source reproduces this independently; it is not asserted to fully explain every reported live-page failure.
- **Fix:** extracted the existing self-contained DOM measurement into `src/shared/page-metrics.ts`; the generator injects this same function before initial printing and maximum-height fallback. The existing tolerances remain unchanged, true dimension changes are still rejected, and native CDP content dimensions still determine the PDF paper. Mismatches log only dimensions. When metadata is enabled, the existing reversible viewport-style preparation also freezes html/body percentage height declarations at their current resolved pixel height. No per-domain bypass, UI/permission/dependency change or screenshot conversion.
- **Actual validation (2026-10-09–10):** check script passes. New `test:page-layout` runs production preparation/generation with actual Chrome protocol transport: 8 cases on Chrome 154.0.8037.98 and Chrome 120.0.6099.109 (old headless), covering first/last/both/no metadata, short/long percentage-height pages, a scaled root, constrained body, and a genuine post-preparation change. Short cases now print once as one page; long case prints once as two pages. Body text/end link and metadata text/links remain searchable/clickable; header/footer positions, temporary style/node/font cleanup and rejection of genuine changes pass. The previous-source run proves both regressions rather than assuming them.
- **Installed controlled flow:** actual unpacked 0.5.5 on Chrome 154 passes full-save, edit-save, real extension CSP/local resources/storage/preview worker, immediate editor language update and active-export cancel/no-new-preview on a local percentage-height fixture. Root/body height overrides, metadata fonts and editor resources are restored. This is separate from actual user file-dialog/Windows acceptance; the prior PDF raster/last-page matrix is historical and was not needlessly rerun for this change.
- **Delivery:** verified 0.5.5 test ZIP: 3,108,175 bytes, 222 files, SHA-256 `04a3bc4235bda48252a184c7d4a3e16527e6a3ca9d6ef5cdab1f969827cfd7e1`; package/build/verify-release pass and package details are recorded in `PRE_RELEASE_TEST_PLAN.md`. Scoped commit/push backup on `fix/pdf-height-settings`; no tag, GitHub Release or store submission. Retest the original Wikipedia URLs before calling the reported real-site problem accepted.

### 2026-10-09 — Codex (0.5.4 settings UI refinement)

- **Scope:** user-requested UI only. Kept all popup TypeScript, settings persistence, capture/edit/preview/download, PDF processing, permissions and dependency versions unchanged. Bumped package/manifest metadata to 0.5.4 to distinguish the test ZIP.
- **Icons and labels:** copied the supplied return and caret SVGs unchanged. Return uses the same 18×18 image and button position as the gear. Three native selects retain labels and keyboard behavior; decorative 14×14 carets ignore pointer events, sit 10 px inside the right edge, and invert with the existing dark theme. Added localized colons to header/footer across all 11 catalogs, consistent with each locale's language label.
- **Layout decision:** this request explicitly supersedes the earlier requirement that settings remain the same width as home. The home stays 320 px. Settings use shared intrinsic label/option columns, a 12 px gap, and content-driven width/height with single-line labels; long labels/options expand settings rather than forcing a wrap. Returning to home or pressing Escape restores 320 px. No JS sizing or replacement picker is introduced; CSS `:has` is supported in the declared Chrome 120 baseline.
- **Actual verification:** existing check script passes. Controlled local popup checks on current Chrome 154 and actual Chrome 120 verify all 11 locales, Chinese colons/aligned 237 px controls in a 320×199 settings view, 12 px label gap, 10 px caret inset, matching return/gear dimensions, dark icons, and home/Escape width restoration. Existing translations currently fit 320 px; synthetic longer label/option probes expand to approximately 436/475 px without overflow or wrapping. This is UI evidence, not a rerun of PDF or platform acceptance.
- **Package:** 0.5.4 ZIP: 3,107,877 bytes, 222 runtime files, SHA-256 `7b36499a58003910830369b74a0ecbe0684282e9dcba0e21a4fe66023730b412`; archive-root manifest and both new SVGs verified.
- **Delivery:** 0.5.4 test ZIP only; scoped commit/push backup under the established workflow. No tag, GitHub Release or store operation. Preserve prior 0.5.3 validation and Windows/Linux acceptance limitations below.

### 2026-10-09 — Codex (0.5.3 height/compatibility/settings test candidate)

- **Authorization and baseline:** the user requested implementation of height regression, Chrome 120/deadline handling, and settings/header/footer, followed by a test ZIP only. Repository workflow authorizes scoped source commit/push backup; public tags, Release and store operations remain excluded. Preserved `7c2467c` (previous cloud-handoff documentation) and based `fix/pdf-height-settings` on it rather than discarding the local commit.
- **Changes:** preserved normal adaptive single pages; passed explicit optimization eligibility for maximum-height fallback, including one page. PDF parsing/rendering/scanning/rewriting/validation now share one dedicated terminable worker; legacy core-js and a feature-detected stream iterator initialize in the actual dependency context. Bundled CMaps, standard fonts and licenses; no native tools, remotely loaded code, extra permission, WASM or OS-name gating. Setup errors select a visible original-PDF fallback.
- **Settings/metadata:** copied the supplied `gear.svg` unchanged to the top-right brand bar. Popup stays 320 px; three native-select rows have content-driven height, immediate local persistence, safe defaults/invalid fallback and failed-write feedback. Eleven actual catalogs support auto/manual language through a common runtime reader and storage events (closed editor shadow root reference retained). Default metadata creates no nodes/space. Header/footer are isolated normal-flow content only at the document start/end, with wrapped sanitized real source URLs, canonical Unicode encoding, bundled Noto Sans, and one export-start timestamp/UTC offset. Added dimensions are measured before common pagination, including near-capacity repagination; final footer/link bounds participate in trim validation.
- **Evidence:** `scripts/check.mjs` passes typecheck, filename/export/catalog/popup and new settings/compatibility checks (including stale read protection, missing stream API, maximum-height single-page branch, and late-worker isolation). `scripts/test-last-page-integration.mjs` exercises actual Chrome PDF output, all 16 metadata combinations on short/long fixtures, long Unicode URLs, capacity boundary, popup storage/auto/manual/error/back behavior, and a deliberately infinite worker. The actual 20-second termination and cancel/recovery experiment tests computation stopping, not merely a resolved timeout promise. Current Chrome 154 additionally loads the unpacked extension under its actual CSP and exercises full-save/edit-save, Chinese naming, closed-shadow editor language updates and resource cleanup. That test exposed a background-tab animation-frame wait; cleanup now cancels a deferred frame after a bounded timer so editor/session cleanup cannot stall when preview becomes active. Full matrices and package details are in `PRE_RELEASE_TEST_PLAN.md`.
- **Validation boundary:** no requested real website was retested. Prior 0.5.1 installed full-save/edit-save/file-dialog results remain historical. Windows regression acceptance and Linux installation remain untested in this session; no complete clean-device matrix or manual 11-language acceptance is claimed. The repository privacy/store drafts include preferences, but no public website policy or store assets were published.
- **Final checks/source:** implementation commit `92987ce`; final actual Chrome 120 matrix also includes a three-page metadata/no-middle-repeat case and a 20,011 ms busy-worker deadline. Current Chrome 154 actual extension flow confirms active cancellation opens no new preview and restores controls. Full-save/edit-save cleanup and closed-shadow language updates pass.
- **Package:** validated 0.5.3 archive: 220 runtime files, 3,106,982 bytes; SHA-256 `7800ceb6aedf888069c54c9e711d9bfbc335a8c0d40fd1b48febd8bfe6b45f4f`. Minimum Chrome remains 120. Package growth and third-party licenses are recorded in the verification record/notices. Package scanning continues to reject real local/file URLs; its generic protocol-diagnostic and binary-resource handling is now tested.
- **Next:** deliver the 0.5.3 test ZIP and wait for maintainer feedback from the reported Windows environment. Keep conservative original-PDF behavior for genuinely unsafe boundaries, and preserve diagnostic browser/dependency versions rather than attributing failures to an OS without evidence.

### 2026-10-08 — Codex (cloud readiness preflight; cloud execution blocked)

- **Scope and evidence:** read the complete current context, applicable agent rules, README, package/manifest, test and release documents, recent Git history and relevant source. Only this context document is changed. Existing accessible project summaries and repository history are partial evidence; full old-conversation inheritance is not claimed.
- **Actual host:** Darwin 24.6.0 arm64. The project root is a non-Git synchronized mirror; the independent development clone remains `repositories/save-web-as-pdf/`. No cloud executor or cloud environment configuration capability was available in this task.
- **Git baseline:** local `main`, cached `origin/main` and GitHub's live `main` endpoint all matched `a24911893ecff6dc04649a281e12d316b8d3272d`; the checkout initially had no uncommitted changes or ahead/behind commits. HTTPS origin is the existing repository. Direct `git fetch origin` failed with DNS resolution failure, so live remote alignment was checked through the GitHub connector instead.
- **Environment:** Node/npm were absent from terminal PATH. An existing bundled Node 24.21.0 was usable without installing or altering the project. npm was unavailable; `npm ci` and `npm run check` both failed to start with `command not found: npm`. Registry HTTPS probing also failed to resolve `registry.npmjs.org`. Existing dependencies enabled the checks below, but a fresh locked npm installation was not completed or certified. Package and lock files remain unchanged.
- **Actual automated result:** direct Node execution of the exact `scripts/check.mjs` configured by `npm run check` exited 0: TypeScript, filename, export logic, 11-locale/60-message i18n, popup UI/link tests, and production build passed. This validates the existing local dependency installation, not a fresh npm/cloud setup.
- **PDF integration:** Chrome 154.0.8037.98 is installed. Direct Node execution of `scripts/test-last-page-integration.mjs` failed at its fixture server with `listen EPERM: operation not permitted 127.0.0.1`, before Chrome launch and before any PDF case ran. No PDF integration case passed in this session.
- **Not performed:** actual cloud setup, fresh `npm ci`, installed-extension manual acceptance, Windows/macOS/Linux cross-platform acceptance, live-site acceptance, minimum-Chrome tests, package/ZIP validation or public release. Historical results above remain historical.
- **Delivery limitation:** GitHub connector branch creation was rejected with `MCP tool call requires approval, but approval policy is never`; no remote branch, commit or PR was created by that attempt. Shell Git network access is also blocked by DNS resolution. Preserve the documentation on local branch `docs/cloud-handoff-2026-10-08`, commit if the environment permits, and push when authorized network/tool access is available. Report the resulting local commit separately; do not claim a remote backup or main/Mac synchronization.
- **Next step:** launch a task in the actual cloud environment on the delivery branch (or updated main after merge), execute the setup/check recipe in section 9, and report new results. Continue the free/open-source, local searchable-PDF design, current UI/permissions/privacy and cross-platform goals. Minimum-Chrome compatibility and installed 0.5.2 acceptance remain future scoped work. No new feature, server, tag, GitHub Release or store submission is authorized by this handoff.

### 2026-10-08 — Codex (development handoff and baseline)

- **Scope:** context recovery, code/document review, proportional checks, and this context update only. No product/UI/permission/dependency/version change and no release operation.
- **Repository recovery:** verified GitHub main at `0072dc8` using the GitHub connector, then cloned into `repositories/save-web-as-pdf/` under the project mirror. The new clone uses `main`, the existing HTTPS origin, and initially had no uncommitted changes or ahead/behind commits. Old temporary clones had lost their Git metadata and source files; no reset, pull, overwrite, or cleanup of them or the synchronized mirror was performed.
- **Accessible history:** read the relevant earlier development chat’s 0.5.1/0.5.2 results and the prompt-generation chat. The latter’s statement that last-page shortening was absent predates implementation and is superseded by `0072dc8`. No separate local memory directory was available; this audit does not claim exhaustive access to every old conversation or erased local edit.
- **Confirmed current behavior:** shared Chrome print generation, bounded single-page retries and maximum-height pagination, reversible editor/page mutations, Unicode filename rules based on the current download input, one-time local IndexedDB handoff, and preview-side final-page optimization with original-PDF fallback for handled errors. All capture modes converge on the same preview. No new architecture is inferred from the model switch.
- **Historical evidence only:** 0.5.1 installed Chrome checks and maintainer-reported Windows/macOS coverage; 0.5.2 controlled Headless Chrome 154 PDF matrix and visual checks from 2026-10-02. No newer installed-0.5.2 acceptance evidence was found. Latest public GitHub Release remains `v0.5.1`; there is no `v0.5.2` tag/Release.
- **This session’s checks:** used bundled Node 24.19.0 and dependencies matching every version in the committed package-lock (temporary package-manager import file removed; committed lock unchanged). Executed `scripts/check.mjs`: typecheck, filename, export/boundary, 11-locale/60-message, popup tests, and production build all passed. Executed `validateDist` and existing test-ZIP structural validation: 30 files. Every rebuilt runtime file matched the existing 0.5.2 test ZIP byte-for-byte. Focused heuristic Node-runtime import/process scanning found no matches (not a full security audit). ZIP SHA-256 still equals `5de8027a86bcd0459269a9e0ae2302d9e8e9c246ca5bcbb2c484f4f3f10e9b50`.
- **New findings:** recorded the minimum-Chrome/missing-Promise-API failure and the cooperative rather than hard total deadline in section 13. These were not fixed because this turn is limited to handoff.
- **Not rerun:** the full real-PDF integration matrix, installed-extension browser flows, clean-device or cross-platform acceptance, screen-reader checks, and store dashboard work. A successful build and archive match do not establish these results.
- **Remaining:** ordinary-Chrome installed 0.5.2 full-save/edit-save preview and download acceptance; minimum-browser compatibility resolution; previously documented interruption/accessibility follow-up. Publication still requires explicit approval. Follow the existing scoped commit/push backup rules for this documentation update.

### 2026-10-02 — Codex (0.5.2 last-page auto height)

- **Worked on:** added conservative last-page height optimization for multi-page PDFs without changing capture, print planning, page breaks, filenames, popup UI, or permissions.
- **Implementation:** the preview locally renders only the last page within fixed resource budgets, treats verified white paper background as blank, includes recorded image and annotation bounds, retains 4 mm plus raster safety padding, and updates matching final-page PDF boxes without translating content. A second parse/render validation gates use of the rewritten PDF; all failures retain the original.
- **Dependencies:** exact `pdfjs-dist` 6.3.289 (Apache-2.0) and `pdf-lib` 1.17.1 (MIT), both bundled locally with license texts. Browser builds remove Node-only branches and no network-loaded code or new permission is used.
- **Validation:** typecheck, focused rules, real Chrome-generated PDF integration matrix, Poppler page-box/render review, localization, popup, filename, build, package validation, Node-API/local-path scan, and npm audit were completed for the beta candidate. See `PRE_RELEASE_TEST_PLAN.md` for the exact matrix and remaining installed-ZIP acceptance step.
- **Release state:** source-only 0.5.2 beta. No tag, GitHub Release, Chrome Web Store action, or public release is authorized by this handoff.

### 2026-09-21 — Codex

- **Worked on:** initialized durable project context and cross-AI operating instructions; audited repository structure, architecture, build/release workflow, current GitHub state, local-vs-remote differences, and secret/local-path risk.
- **Changed:** `PROJECT_CONTEXT.md`, `AGENTS.md`, `CLAUDE.md`, and minimal `.gitignore` safety patterns only.
- **Important decisions:** `PROJECT_CONTEXT.md` is the primary context source; meaningful verified work normally gets committed and pushed for backup, while tags and GitHub Releases require explicit user approval; this task itself must remain uncommitted/unpushed pending review.
- **Current state:** local snapshot `0.4.5`; GitHub `main` at `7700017`; latest published release `v0.4.2`; current mirror has no `.git` directory and includes substantial source/doc changes beyond GitHub `main`.
- **Validation:** heuristic current-tree and available-history scans found no credential/private-key/local-path indicators. Documentation consistency and ignore behavior were checked. The full existing check script passed (TypeScript, filename, export logic, all 11 locale catalogs, and build); no business source was edited.
- **Remaining work:** complete manual browser and clean-device acceptance testing before any approved public release.
- **Recommended next step:** continue testing the source-only 0.4.5 beta; fix any reproducible regression in a scoped commit, and wait for explicit release approval before tagging or publishing.

### 2026-09-21 — Codex (0.4.5 beta source sync)

- **Worked on:** moved from the ChatGPT project mirror to an authoritative Git checkout, verified `origin/main`, audited all 23 pre-existing beta differences, and unified the Git/Release workflow documentation.
- **Confirmed beta scope:** maximum-height pagination for overlong pages, focused export regression coverage, compact popup status/error behavior, matching localization and product documentation, and synchronized `0.4.5` version metadata.
- **Excluded:** local prompt/analysis files, generated build output, dependencies, credentials, tags, GitHub Releases, and public release packages.
- **Validation:** the existing typecheck, filename tests, export-logic tests, localization tests (11 catalogs, 58 messages), and production build passed before this source sync. The built bundles contained no detected Node-only runtime or personal local-path markers.
- **Release state:** source-only beta; no tag or public release is authorized by this handoff.

### 2026-09-27 — Codex (0.4.6 popup UI)

- **Worked on:** rebuilt the popup presentation around the supplied reference layout while preserving export, editing, cancellation, status, and error flows.
- **Changed:** added the supplied popup brand and globe SVGs; added localized prompt/footer copy; centralized external destinations and the empty review URL in `src/popup/links.ts`; changed extension-owned primary accents from blue to black; and added popup UI/link tests.
- **Important decision:** `CHROME_WEB_STORE_REVIEW_URL` stays empty until the real listing review URL exists. The rating entry remains visible with disabled semantics and no navigation.
- **Release state:** source-only beta; no tag, GitHub Release, store submission, or public package is authorized by this handoff.

### 2026-09-27 — Codex (0.4.7 popup spacing)

- **Worked on:** tightened the popup's natural content height and resized the footer navigation to match the main action width more closely.
- **Changed:** removed bottom padding from the main content, gave the footer equal block padding, increased footer text to 12px and interactive targets to at least 24px, and added layout regression assertions.
- **Status behavior:** the status/error element remains `display: none` while empty and adds only its actual content height when shown, with a 120px scroll limit for long messages.
- **Release state:** a test ZIP may be produced for user acceptance, but no tag, GitHub Release, or store submission is authorized until the user confirms testing passed.

### 2026-09-27 — Codex (0.4.8 compact footer)

- **Worked on:** changed only the footer distribution requested during beta review.
- **Changed:** retained the existing globe size, 12px link text, 24px interaction targets, and equal 16px block padding while centering the links as a compact group with 6px gaps.
- **Release state:** test ZIP only; no tag, GitHub Release, or store submission is authorized until the user confirms testing passed.

### 2026-09-27 — Codex (0.4.9 refined popup scale)

- **Worked on:** reduced only the popup's visual scale and surrounding whitespace after beta review.
- **Changed:** set the popup to 320px wide; reduced the brand icon/header, content spacing, and action controls; retained readable 14px main/button text; and preserved the footer's 16px globe, 12px labels, and 24px minimum link targets.
- **Localization:** long footer labels may wrap within the narrower popup instead of overflowing; the normal Chinese layout remains compact.
- **Release state:** test ZIP only; no tag, GitHub Release, or store submission is authorized until the user confirms testing passed.

### 2026-09-27 — Codex (0.5.0 lighter popup typography)

- **Worked on:** adjusted only popup typography and icon sizing after beta visual review.
- **Changed:** removed the bold title weight; changed title/body/button/footer/status text to 15/13/13/11/11px; changed the brand/globe icons to 22/14px; and set the light-theme brand-header background to `#f9f9f9`.
- **Unchanged:** popup width, spacing, minimum interaction targets, error behavior, PDF capture, and filename behavior.
- **Release state:** test ZIP only; no tag, GitHub Release, or store submission is authorized until the user confirms testing passed.
