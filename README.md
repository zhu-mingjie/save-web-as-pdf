# Save Web as PDF

A free, open-source Chrome extension that saves web pages as searchable PDFs, preserving their layout, images, and links where supported.

[Download](https://github.com/zhu-mingjie/save-web-as-pdf/releases/latest) · [Report an issue](https://github.com/zhu-mingjie/save-web-as-pdf/issues) · [Privacy policy](https://miengieh.com/save-web-as-pdf/privacy/)

## Features

Save the full webpage for offline reading, or remove the parts you don’t need before saving.

- Search, select, and copy text in the PDF. Keep the page layout, images, colors, and links where supported.
- Save web apps, chats, and documents that scroll inside a pane, not only their first screen. Content that appears while you scroll, and long lists and tables that show only a few rows at a time, are saved as well.
- Save shorter webpages as one continuous PDF page. Longer webpages are split into equal pages, so the PDF ends where the webpage ends.
- Save infinite-scroll pages such as social media feeds. The extension saves what loads within a set range and stops when no new content appears.
- Save webpages in the colors you see. If your computer is set to dark colors, webpages that follow this setting stay dark in the PDF. Comment boxes, videos, and other embedded content keep their backgrounds (Chrome 125 or later).
- Remove unwanted page elements before export. Undo or redo individual edits, or restore everything you removed.
- Preview the PDF and choose where to save it. The suggested filename comes from the webpage title, and you can edit it before downloading.
- Optionally add the source URL, save time, or both to the first-page header, the last-page footer, or both.
- Use your browser’s language or choose from 52 interface languages, including right-to-left layouts for Arabic, Hebrew, and Persian.

To save a webpage, open Save Web as PDF from the Chrome toolbar. Choose Save Full Page to export it immediately, or Edit Before Saving to clean it up first. In the preview, click Download PDF to save the file. You can use other tabs while a webpage is being saved.

The extension processes the webpage and generates the PDF locally in Chrome. Your webpage and PDF stay on your device. No account is required.

## Install

Save Web as PDF works with **desktop Google Chrome 120 or later** on Windows, macOS, and Linux.

### From the Chrome Web Store

Open [Save Web as PDF in the Chrome Web Store](https://chromewebstore.google.com/detail/save-web-as-pdf/neaeibjfjpefgmibldnnalpnlhmbmamp), click **Add to Chrome**, then confirm with **Add extension**.

### From GitHub Releases

1. Open the [latest release](https://github.com/zhu-mingjie/save-web-as-pdf/releases/latest). Under **Assets**, download the ZIP whose name starts with `save-web-as-pdf-v`.
2. Extract the ZIP into a folder you can keep on your computer.
3. Open `chrome://extensions` in Chrome and enable **Developer mode**.
4. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

The release ZIP is ready to use and requires no build tools.

## Privacy and permissions

PDF generation and temporary storage happen locally in Chrome. The extension does not upload your webpages or PDFs and has no accounts, analytics, or backend service. See the [privacy policy](https://miengieh.com/save-web-as-pdf/privacy/) for details.

The `debugger` permission is used to ask Chrome to generate the PDF. It is used only during an export, and the debugger connection is released afterward. During an export, Chrome shows a bar saying that the extension started debugging the browser. **Cancel** in that bar stops the export.

## Limitations

- Chrome internal pages, the Chrome Web Store, and other protected pages cannot be saved.
- Dynamic pages, infinite scrolling, and embedded media may cause missing content, layout differences, or export failures. Not every website can be saved completely.
- Close DevTools on the source tab before exporting to avoid a debugger conflict.
- If another extension, such as a password manager, shows its own box in the webpage, the box is left out of the PDF and loads again afterward. Text typed there but not submitted is lost.

## Feedback and contributions

[Open an issue](https://github.com/zhu-mingjie/save-web-as-pdf/issues) or email [support@miengieh.com](mailto:support@miengieh.com). If you encounter a reproducible problem, include a publicly shareable page URL, your Chrome and extension versions, and the error message. Do not send passwords, cookies, or other sensitive credentials. Compatibility issues that can be addressed safely may receive targeted fixes, but support for every website cannot be guaranteed.

Thanks to [@xuanzhaogao](https://github.com/xuanzhaogao) for suggesting the source URL and save-time footer in [PR #1](https://github.com/zhu-mingjie/save-web-as-pdf/pull/1).

## License

Source code and original project assets are licensed under [MIT](LICENSE). Bundled third-party components retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Development

See the [development guide](DEVELOPMENT.md), [test plan and verification records](PRE_RELEASE_TEST_PLAN.md), [release process](RELEASING.md), and [technical context](PROJECT_CONTEXT.md).
