# Chrome Web Store Listing — Save Web as PDF

> Last Updated: 2026-12-13 (0.5.9 published on GitHub by the maintainer; store update by the maintainer)

## Store Listing

**Extension Name**

Save Web as PDF

**Short Description**

A free, open-source Chrome extension that saves web pages as searchable PDFs, preserving layout, images, and links where supported.

This is the manifest `description` (`extensionDescription` in every `_locales/*/messages.json`); the store shows it as the listing summary. Chrome limits it to 132 characters, which `scripts/test-i18n.mjs` enforces for every locale.

**Detailed Description**

Save the current webpage as a PDF while preserving searchable and selectable text wherever Chrome supports it. Shorter webpages remain one continuous page; longer webpages use the longest safe page size to keep the page count low.

FEATURES
• Save shorter webpages as one continuous PDF page
• Automatically split longer webpages into the fewest practical pages
• Safely shorten the final page when the remaining content uses only part of a maximum-height page
• Preserve visible layout, images, colors, tables, links, and searchable text where supported
• Keep viewport-sized sections stable on modern responsive webpages
• Save the complete question section and requested answer from supported Zhihu answer links without unrelated recommendations
• Remove unwanted page elements before saving
• Undo, redo, or restore edits before export
• Preview the generated PDF before downloading
• Keep page processing and temporary PDF data on your device
• Automatically match Chrome or choose one of 52 interface languages, including right-to-left layouts for Arabic, Hebrew, and Persian, with English fallback
• Optionally add the source URL and export time once at the document start/end

HOW TO USE
1. Open the webpage you want to save.
2. Open Save Web as PDF from the Chrome toolbar.
3. Choose Save Full Page, or choose Edit Before Saving to remove unwanted elements.
4. Review the PDF preview and download the file.

PRIVACY
The selected webpage and generated PDF are processed locally in Chrome and are not uploaded to the developer or any third party. Temporary preview data is removed after the preview reads it. The extension has no analytics, advertising, accounts, or backend service.

PERMISSIONS
The extension accesses only the active page after you open it and choose an action. It temporarily uses Chrome's page-rendering capability to create the PDF and releases that access during cleanup.

Version 0.5.5 — Published on GitHub with explicit maintainer authorization on 2026-10-10. Includes local language/header/footer settings, PDF height/Chrome 120 compatibility improvements, refined settings layout and print dimension/percentage-height fixes. Chrome Web Store submission is not authorized.

**Category**

Productivity

**Language**

English

## Single Purpose

Save a webpage selected by the user as a searchable PDF with the fewest practical pages, optionally after removing unwanted elements.

## Permissions Justification

| Permission | Justification |
|---|---|
| `activeTab` | Gives temporary access only to the active webpage after the user opens the extension, so the extension can prepare that page for the requested export. |
| `scripting` | Injects the locally bundled page-preparation and optional editing controls into the active webpage after the user requests them. |
| `debugger` | Temporarily connects to the selected tab so Chrome can render that webpage as a searchable PDF. It is attached only during generation and detached during cleanup or cancellation. |
| `downloads` | Fallback Save As flow when the user clicks Download PDF in the preview and the browser's native save dialog is unavailable. |
| `storage` | Stores ephemeral per-tab export coordination in session storage and three persistent preferences (language, header, footer) in local storage. No website content is stored in these preferences. |

No host permissions are requested. The extension does not request the `tabs` permission; `activeTab` provides the narrower, user-initiated access needed for the current page.

## Privacy & Data Use

**Data handled locally**

- Website content and layout selected for PDF export
- Page title
- Source URL with query parameters and fragments removed
- Generated PDF
- Ephemeral tab-specific export state without page content
- Persistent language/header/footer choices and optional export timestamp

**Transmission and sharing**

No webpage content or generated PDF data is transmitted to the developer or third parties. There is no analytics, advertising, tracking, account system, remote API, or backend service. The popup includes user-initiated links to the project website, support page, and source repository; they open only when selected.

**Retention**

The temporary PDF database record is deleted when the preview reads it. Interrupted records are eligible for cleanup after 24 hours. Export coordination state is removed after completion or cancellation and otherwise expires with the browser session. Preferences remain locally until changed or the extension is removed.

**Limited Use certification**

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.

**Privacy Policy URL**

[https://miengieh.com/save-web-as-pdf/privacy/](https://miengieh.com/save-web-as-pdf/privacy/)

This is the selected public policy URL. On 2026-10-01 it returned HTTP 200 without sign-in and disclosed local page/PDF processing, current permissions, IndexedDB/session retention, external links, support email handling, and no developer-operated processing backend or analytics. Entering it in the Chrome Web Store Developer Dashboard remains the maintainer's responsibility. Support contact: [support@miengieh.com](mailto:support@miengieh.com).

The repository privacy policy now includes persistent preferences. The public website policy and store assets have not been updated in this task; synchronize them before an approved publication.

## Graphic Assets

- Extension icons: `icons/icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png`
- Store icon: `icons/icon-128.png`
- Small promotional image: `store-assets/small-promo-440x280.png`
- Popup screenshot: `store-assets/screenshot-popup-640x400.png`
- Chrome's current official image guidance accepts 1280×800 or 640×400 full-bleed screenshots with square corners; this project retains 640×400 for the compact popup.
- `store-assets/screenshot-popup-640x400.png` is a real 640×400 capture of the installed final 0.5.1 popup, including the current black primary action, brand header, compact resource links, and disabled rating entry.
- Recommended additional screenshot: capture the completed PDF preview during the final Chrome acceptance test.
- Marquee promotional image: optional, not prepared

## Publishing Readiness

- [x] Manifest V3
- [x] Narrow single purpose
- [x] Permission justifications prepared
- [x] No remote code or network data transmission
- [x] Privacy policy text prepared
- [x] 128×128 store icon prepared and included in the extension package
- [x] 440×280 small promotional image prepared
- [x] Replace the 640×400 popup screenshot with a real capture from the final 0.5.1 build
- [x] Chrome Web Store ZIP places `manifest.json` at the archive root
- [x] Support and privacy contact set to `support@miengieh.com`
- [x] Final public privacy-policy URL selected and documented
- [x] Confirmed the final privacy-policy URL returned HTTP 200 without sign-in and matched the current extension behavior on 2026-10-01
- [ ] Enter the final privacy-policy URL in the Developer Dashboard
- [ ] Complete the Developer Dashboard privacy disclosures and Limited Use certification
- [ ] Optionally capture a second screenshot showing the completed PDF preview
- [x] Maintainer reports successful installation/use on Windows without development tools and on macOS; this is prior user verification, not a new 0.5.1 regression result
- [x] MIT License added for the source code and original project assets

## Version History

### 0.5.9 — 2026-12-13 (published on GitHub by the maintainer; store update by the maintainer)

- Interface in 52 languages, including Latin American Spanish, with right-to-left layouts for Arabic, Hebrew and Persian
- PDFs end where the webpage ends; long webpages are split into equal pages
- Webpages that Chrome would print scaled down, such as pages with wide carousels, are saved at full size
- Infinite-scroll and masonry pages are saved within a set range and stop when no new content appears
- Release package reduced from about 3.1 MB to 1.2 MB
- No permission changes

### 0.5.8 — 2026-12-09 (prepared; GitHub Release and store update by the maintainer)

- New extension summary in all 11 interface languages: "A free, open-source Chrome extension that saves web pages as searchable PDFs, preserving layout, images, and links where supported."
- The popup's Rate this extension link now opens the extension's Chrome Web Store review page
- No other functional changes

### 0.5.7 — 2026-12-03 (tested; GitHub Release approved, published by the maintainer; not submitted to the store)

- Shortened the final PDF page on pages with a solid coloured background (such as Wikipedia) and with side columns stretched to the page height; gradient backgrounds are still left unchanged

### 0.5.6 — 2026-12-03 (test build; not published)

- Download PDF now opens the browser's native save dialog pre-filled with the webpage-title filename, so download-manager extensions can no longer replace it with a random (UUID) name; Chrome's downloads Save As flow remains as a fallback

### 0.5.5 — 2026-10-10 (published on GitHub; not submitted to the store)

- Added optional source URL and save time at the end of the PDF, with independent header/footer choices and locally saved interface language
- Added conservative final-page shortening, Chrome 120 compatibility handling and a hard deadline for optional PDF processing
- Refined settings icons, labels and adaptive dropdown spacing
- Fixed inconsistent print dimension checks and root/body percentage-height behavior with metadata
- Credited @xuanzhaogao for the source-footer suggestion; discussion in [PR #1](https://github.com/zhu-mingjie/save-web-as-pdf/pull/1)
- GitHub v0.5.5 is published; store screenshots/privacy-site synchronization and store submission remain separate pending work

### 0.5.2 — 2026-10-02

- Shortened only the final page of multi-page PDFs when local rendered-content, image, and annotation bounds can be verified safely
- Preserved the existing page count, all earlier page sizes, searchable final-page text, and link annotations; ambiguous or failed cases keep the original PDF
- Added a fixed 4 mm bottom-padding target plus raster safety allowance, bounded local processing, and real-PDF regression coverage
- Bundled PDF.js and pdf-lib locally with their license texts; no new permission, backend, remote code, or user-side development tool is required

### 0.5.1 — 2026-10-01

- Replanned nominal single-page prints with Chrome's maximum safe page height when Chrome unexpectedly returned multiple pages
- Accepted complete multi-page output after bounded replanning while preserving PDF structure and page-count checks
- Restored editable preview filenames and used the current sanitized input value for the actual download request
- Added regression coverage for boundary planning, PDF completeness, Unicode filenames, repeated extensions, blank input, and reserved names

### 0.5.0 — 2026-09-27

- Changed the popup title to regular weight
- Reduced popup text and icons to approximately 90% of their previous sizes using integer pixel values
- Updated the popup brand-header background to `#f9f9f9` in the light theme
- Kept the popup layout, interaction targets, and PDF behavior unchanged

### 0.4.9 — 2026-09-27

- Reduced the popup width, brand area, content spacing, and action controls for a more refined compact layout
- Preserved readable main text and the existing footer icon, text, and interaction-target sizes
- Allowed unusually long localized footer labels to wrap instead of overflowing the popup

### 0.4.8 — 2026-09-27

- Kept the enlarged footer icon and text while returning the four project links to a compact centered group

### 0.4.7 — 2026-09-27

- Reduced unused popup space while keeping status and error details available when needed
- Enlarged the footer links and aligned their left and right edges with the main actions
- Balanced the space above and below the footer links for a more compact layout

### 0.4.6 — 2026-09-27

- Refreshed the popup with the supplied brand icon, clearer hierarchy, black primary actions, and a compact footer
- Added localized links for the project website, support page, extension rating, and GitHub repository
- Kept the rating entry disabled until the real Chrome Web Store review URL is configured
- Unified extension-owned primary actions in the editor and preview with the black brand accent

### 0.4.5 — 2026-09-21

- Removed unused empty space below the popup controls during normal use
- Displayed status and error messages only when present
- Limited long error messages to a scrollable region so the popup stays within Chrome's size limits

### 0.4.4 — 2026-09-21

- Kept webpages within Chrome's safe single-page height as one continuous PDF page
- Exported longer webpages across maximum-height PDF pages instead of rejecting multi-page output
- Preserved searchable text, selectable text, links, and browser-rendered page content without a screenshot fallback

### 0.4.2 — 2026-09-18

- Restored automatic PDF naming from the webpage's current title
- Repaired common percent-encoded and UTF-8-misdecoded title text before suggesting the filename
- Preserved readable Unicode filenames across supported desktop platforms

### 0.4.1 — 2026-09-12

- Corrected a popup sizing issue that caused localized headings and buttons to wrap vertically

### 0.4.0 — 2026-09-12

- Added automatic UI localization for English, Simplified Chinese, Traditional Chinese, German, Italian, Spanish, Portuguese, French, Japanese, and Korean
- Added localized progress, cancellation, preview, editor, accessibility, and user-facing error messages
- Updated the privacy contact and compatibility guidance

### 0.3.4 — 2026-09-12

- Corrected focused Zhihu exports to keep the main question section instead of the duplicate title shown in the top navigation

### 0.3.3 — 2026-09-12

- Preserved the complete question section on supported Zhihu answer links while continuing to export only the requested answer

### 0.3.2 — 2026-09-12

- Prevented viewport-sized sections and spacing from expanding with the PDF page
- Added focused export for supported Zhihu answer links while excluding unrelated answers and fixed interface elements
- Bounded dynamic-feed preparation and added consecutive layout-stability checks
- Improved errors for changing layouts, inaccessible page styles, export limits, and unverifiable multi-page output
- Added export-logic regression tests and verified one-page output on the project website and DeepSeek Harness at two viewport sizes

### 0.3.1 — 2026-09-06

- Replaced the extension icon at every required Chrome size
- Updated the Chrome Web Store promotional image to use the new icon
- Rebuilt and verified the cross-platform release package

### 0.3.0 — 2026-09-05

- Corrected Chrome Web Store ZIP structure
- Added export cancellation and service-worker-safe session coordination
- Reduced temporary data retention and sanitized stored source URLs
- Rejected PDF output whose single-page result cannot be verified
- Added accessible status messaging, native instructions dialog, focus styling, and extension icons
- Added privacy, store listing, and release-testing documentation

### 0.2.0

- Added cross-platform packaging and filename handling
- Added local preview and download workflow

## Review Notes

The `debugger` permission is used only because Chrome's native PDF rendering command is exposed through the tab debugging interface. It is never used to inspect unrelated tabs, monitor browsing, execute remote code, or transmit data. The extension connects only after the user requests an export and disconnects in cleanup, including errors and cancellation.

Known platform limitations are listed in `README.md`. Store copy must not claim perfect fidelity for canvas, WebGL, video, protected pages, or extremely large webpages.
