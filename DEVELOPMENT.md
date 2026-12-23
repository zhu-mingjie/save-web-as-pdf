# Development Guide

## Requirements and installation

- [Node.js](https://nodejs.org/) 22.13 or newer and npm
- Desktop Google Chrome 120 or later; another compatible Chromium browser may work, but does not replace Chrome acceptance

From the repository root:

```bash
npm ci
npm run check
```

`npm ci` installs the committed dependency lockfile. `npm run check` runs TypeScript validation, filename, export-logic, locale, settings/compatibility and popup tests, then a production build. These checks do not establish installed-browser or cross-platform acceptance.

For a development build:

```bash
npm run build
```

Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the generated `dist/` folder containing `manifest.json`. Do not load the repository root. Reload the extension after rebuilding. Build removes the previous `dist/`, compiles the browser entry points, and copies the Manifest V3 runtime assets.

## Targeted checks

```bash
npm run typecheck
npm run test:filename
npm run test:export
npm run test:i18n
npm run test:settings
npm run test:popup
npm run test:page-layout
npm run test:pdf-integration
npm run test:extension-runtime
npm run test:capture-range
```

GitHub Actions (`.github/workflows/ci.yml`) runs all of these on every push and pull request to `main`, using the runner's installed Chrome with `LANG=C.UTF-8`; it only reads the repository and creates no commits. The last four commands require a runnable local Chrome executable and local fixture/debugging access; `test:pdf-integration` and `test:extension-runtime` build first. `test:page-layout` exercises production preparation/printing and layout stability; `test:pdf-integration` covers controlled PDF, metadata, settings and worker lifecycle cases; `test:extension-runtime` uses current Chrome's Extensions debugging API for actual extension URLs/CSP and, on local fixtures, full-save and edit-save, an export in a background tab, a popup that is closed and reopened, a failure that nobody saw, the editor's frames, retry and Escape, a frame of another site, and a second extension that puts frames of its own into the page; `test:capture-range` exports the fixtures in `scripts/fixtures/capture-range/` (virtualized, recycled, masonry, append-only, stalled and skeleton feeds, media in feeds, a long blank tail, fixed overlays, breakpoints at the width of the window, lengths in viewport units from readable and cross-origin sheets, clipped carousels, pages that need more room in print, wide pages, forced page breaks, content that is revealed on scroll, bars that stick to the window, scrolling panes, chats and feeds that go on loading, a body as high as the window, frames of other sites, virtualized lists at several window heights, very long articles, pages over the height limit, and pages on a computer that is set to dark colors, for which a second browser is started) and checks that each PDF covers exactly the captured range and is drawn at full scale (0.75 pt per CSS px, no print-time shrinking). `CHROME_WINDOW_SIZE` (such as `1366,768`) and `CHROME_SCALE` (such as `1.75`) repeat it in another window or on a scaled display; run it that way after changes to scrolling, lists or printing. CI does so for a small window and for a 4K display, both at 175 %. They are separate from the fast checks. Browser selection, output options, historical results and outstanding manual acceptance are recorded in [PRE_RELEASE_TEST_PLAN.md](PRE_RELEASE_TEST_PLAN.md).

## Architecture and contribution constraints

The runtime uses Chrome Extension APIs, `Page.printToPDF` through the Chrome DevTools Protocol, IndexedDB, standard Web APIs, and locally bundled browser builds of PDF.js and pdf-lib. Node.js, npm, TypeScript and esbuild are development tools only. Runtime code must not require OS-specific shell commands, native applications, fixed filesystem paths, Native Messaging, Node-only APIs, or remotely loaded code.

Preserve the free/open-source, local searchable-PDF design, minimal permissions, existing UI, localization parity, and cleanup after success, failure or cancellation. The debugger connection is temporary and released during cleanup. Technical decisions, browser compatibility details and known boundaries are maintained in [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md); privacy and bundled licenses are in [PRIVACY.md](PRIVACY.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Read [AGENTS.md](AGENTS.md) and the complete project context before AI-assisted changes. Inspect existing Git changes and preserve unrelated work. Commit and push meaningful verified work for backup; source backup does not authorize tags, Releases or store submission. Packaging and publication rules are maintained in [RELEASING.md](RELEASING.md).
