# Chrome Web Store Listing — Save Web as PDF

> Last updated: 2026-12-22. Published version: 0.5.9 (GitHub and [Chrome Web Store](https://chromewebstore.google.com/detail/save-web-as-pdf/neaeibjfjpefgmibldnnalpnlhmbmamp), both 2026-12-14). The texts below are those for 0.6.0. The store shows the ones of 0.5.9 until the maintainer has submitted the new version and it has passed the review.

## Store Listing

**Extension Name**

Save Web as PDF

**Short Description**

A free, open-source Chrome extension that saves web pages as searchable PDFs, preserving layout, images, and links where supported.

This is the manifest `description` (`extensionDescription` in every `_locales/*/messages.json`); the store shows it as the listing summary. Chrome limits it to 132 characters, which `scripts/test-i18n.mjs` enforces for every locale.

**Detailed Description**

A free, open-source Chrome extension that saves web pages as searchable PDFs, preserving their layout, images, and links where supported.

Save the full webpage for offline reading, or remove the parts you don't need before saving.

- Search, select, and copy text in the PDF. Keep the page layout, images, colors, and links where supported.
- Save web apps, chats, and documents that scroll inside a pane, not only their first screen. Content that appears while you scroll, and long lists and tables that show only a few rows at a time, are saved as well.
- Save shorter webpages as one continuous PDF page. Longer webpages are split into equal pages, so the PDF ends where the webpage ends.
- Save infinite-scroll pages such as social media feeds. The extension saves what loads within a set range and stops when no new content appears.
- Save webpages in the colors you see. If your computer is set to dark colors, webpages that follow this setting stay dark in the PDF. Comment boxes, videos, and other embedded content keep their backgrounds (Chrome 125 or later).
- Remove unwanted page elements before export. Undo or redo individual edits, or restore everything you removed.
- Preview the PDF and choose where to save it. The suggested filename comes from the webpage title, and you can edit it before downloading.
- Optionally add the source URL, save time, or both to the first-page header, the last-page footer, or both.
- Use your browser's language or choose from 52 interface languages, including right-to-left layouts for Arabic, Hebrew, and Persian.

To save a webpage, open Save Web as PDF from the Chrome toolbar. Choose Save Full Page to export it immediately, or Edit Before Saving to clean it up first. In the preview, click Download PDF to save the file. You can use other tabs while a webpage is being saved.

The extension processes the webpage and generates the PDF locally in Chrome. Your webpage and PDF stay on your device. No account is required.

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
| `debugger` | Temporarily connects to the selected tab, including the frames embedded in it, so Chrome can render that webpage as a searchable PDF. It is attached only while an export runs, which also keeps the page loading its content when the user switches to another tab, and detached during cleanup or cancellation. |
| `downloads` | Fallback Save As flow when the user clicks Download PDF in the preview and the browser's native save dialog is unavailable. |
| `storage` | Stores ephemeral per-tab export coordination in session storage and three persistent preferences (language, header, footer) in local storage. No website content is stored in these preferences. |

No host permissions are requested. The extension does not request the `tabs` permission; `activeTab` provides the narrower, user-initiated access needed for the current page.

## Privacy & Data Use

**Data handled locally**

- Website content and layout selected for PDF export
- Page title
- Source URL with query parameters and fragments removed
- Generated PDF
- Ephemeral tab-specific export state without page content, including the text of an error message until the popup has shown it
- Persistent language/header/footer choices and optional export timestamp

**Transmission and sharing**

No webpage content or generated PDF data is transmitted to the developer or third parties. There is no analytics, advertising, tracking, account system, remote API, or backend service. The popup includes user-initiated links to the project website, support page, source repository, and the extension's review page in the Chrome Web Store; they open only when selected.

**Retention**

The temporary PDF database record is deleted when the preview reads it. Interrupted records are eligible for cleanup after 24 hours. Export coordination state is removed after completion or cancellation and otherwise expires with the browser session. Preferences remain locally until changed or the extension is removed.

**Limited Use certification**

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.

**Privacy Policy URL**

[https://miengieh.com/save-web-as-pdf/privacy/](https://miengieh.com/save-web-as-pdf/privacy/)

The page is public and dated December 7, 2026. It matches version 0.5.9 except that it does not mention the Chrome Web Store review link, which the popup has had since 0.5.8. `PRIVACY.md` has the text for version 0.6.0; the maintainer updates the website before publishing that version. Support contact: [support@miengieh.com](mailto:support@miengieh.com).

## Graphic Assets

- Extension icons: `icons/icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png`; since 0.6.0 with a thin white line for dark backgrounds
- Store icon: `icons/icon-128.png`
- Small promotional image: `store-assets/small-promo-440x280.png`
- Popup screenshot: `store-assets/screenshot-popup-640x400.png`
- Chrome's current official image guidance accepts 1280×800 or 640×400 full-bleed screenshots with square corners; this project retains 640×400 for the compact popup.
- `store-assets/screenshot-popup-640x400.png` shows the popup of the installed 0.6.0 build on a plain background, rendered from a capture at twice its size.
- Optional additional screenshot: the completed PDF preview.
- Marquee promotional image: optional, not prepared

## Publishing Readiness

Done once and still valid:

- [x] Manifest V3, narrow single purpose, permission justifications, no remote code or network data transmission
- [x] Listing, privacy policy URL, privacy disclosures and support contact entered by the maintainer (visible in the published listing)
- [x] 128×128 store icon, 440×280 small promotional image, 640×400 popup screenshot
- [x] MIT License for the source code and original project assets

For 0.6.0:

- [x] ZIP with `manifest.json` at its root, checked by `npm run package` and `npm run verify:release`; permissions unchanged
- [x] New popup screenshot prepared
- [x] Maintainer accepted the fifth test ZIP on 2026-12-22 (functions with the third, the icon with the fourth and fifth)
- [x] Maintainer approved pushing `main` and asked for the release texts
- [ ] GitHub Release `v0.6.0` created by the maintainer
- [ ] Website privacy policy updated from `PRIVACY.md`, before the store submission
- [ ] New ZIP, screenshot and store icon uploaded to the Developer Dashboard; `debugger` justification updated from the table above

## Version History

### 0.6.0 — 2026-12-22 (accepted by the maintainer; not published yet)

- Content that appears only while scrolling (entrance animations) is saved instead of left blank
- Pages that scroll inside a pane, such as web apps, chats and mail, are saved in full instead of only their first screen; chats that load older messages are saved with the newest ones
- The PDF is the same wherever you have scrolled to: headers and bars that follow the window no longer cover text in the middle
- Long lists, tables and code views that keep only the visible rows are saved with every row
- Very long pages and long articles with late images are saved completely
- Fixed pages that lost most of their text or their last lines, such as Wikipedia and CSDN articles, and long pages with picture carousels that could not be saved at all
- Text and boxes sized by the window height keep their size in the PDF; content hidden beside the page no longer shrinks it, and the PDF has the same layout as the window also at common window widths, on pages with paper settings of their own and in centered columns with late pictures
- If your computer is set to dark colors, pages that follow it are saved in their dark design, as on screen
- Comment boxes, video players and other content from other sites keep their colors and backgrounds (Chrome 125 or later)
- Pages can be saved while another extension, such as a password manager, shows its own menu or box in them
- The toolbar icon can be seen in Chrome's dark mode
- An export goes on when you switch tabs or close the popup, and the popup shows it again when reopened; Cancel in Chrome's debugging bar stops it
- The editor can remove embedded frames, and keeps your edits when an export fails or is canceled
- Fixed titles with quotation marks after capital letters, hard-to-read errors in the dark theme and an error message that stayed after saving had worked
- Faster on large pages, and a smaller download (about 0.93 MB)
- No permission changes

### 0.5.9 — 2026-12-14 (published on GitHub and in the Chrome Web Store by the maintainer)

- Interface in 52 languages, including Latin American Spanish, with right-to-left layouts for Arabic, Hebrew and Persian
- PDFs end where the webpage ends; long webpages are split into equal pages
- Webpages that Chrome would print scaled down, such as pages with wide carousels, are saved at full size
- Infinite-scroll and masonry pages are saved within a set range and stop when no new content appears
- Release package reduced from about 3.1 MB to 1.2 MB
- No permission changes

### 0.5.8 — 2026-12-09 (published on GitHub by the maintainer; a store update is not recorded)

- New extension summary in all 11 interface languages: "A free, open-source Chrome extension that saves web pages as searchable PDFs, preserving layout, images, and links where supported."
- The popup's Rate this extension link now opens the extension's Chrome Web Store review page
- No other functional changes

### 0.5.7 — 2026-12-03 (published on GitHub; first version seen in the Chrome Web Store, on 2026-12-09)

- Shortened the final PDF page on pages with a solid coloured background (such as Wikipedia) and with side columns stretched to the page height; gradient backgrounds are still left unchanged

### 0.5.6 — 2026-12-03 (test build; published on GitHub for the record on 2026-12-09)

- Download PDF now opens the browser's native save dialog pre-filled with the webpage-title filename, so download-manager extensions can no longer replace it with a random (UUID) name; Chrome's downloads Save As flow remains as a fallback

### 0.5.5 — 2026-10-10 (published on GitHub; not submitted to the store)

- Added optional source URL and save time at the end of the PDF, with independent header/footer choices and locally saved interface language
- Added conservative final-page shortening, Chrome 120 compatibility handling and a hard deadline for optional PDF processing
- Refined settings icons, labels and adaptive dropdown spacing
- Fixed inconsistent print dimension checks and root/body percentage-height behavior with metadata
- Credited @xuanzhaogao for the source-footer suggestion; discussion in [PR #1](https://github.com/zhu-mingjie/save-web-as-pdf/pull/1)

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
