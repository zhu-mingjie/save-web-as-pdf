# Privacy Policy for Save Web as PDF

Last updated December 22, 2026

Save Web as PDF lets you edit the current webpage, preview it as a PDF, and save a copy. The extension does this on your device. The developer does not receive your webpages, PDFs, filenames, or export logs. No account is required.

## What the extension accesses

When you choose **Save Full Page** or **Edit Before Saving**, the extension reads the selected tab’s title, address, content, and layout. It uses them to prepare the page for printing, suggest a filename, and show the source in the preview. In edit mode, it temporarily keeps track of the elements you remove so you can undo, redo, or restore them. It does not monitor other tabs or collect your browsing history.

Chrome prints what the selected page renders, which can include text, images, links, and private information from a signed-in page. While preparing the page, the extension may scroll it to load additional content. This can cause the page to request resources from the sites it normally contacts.

You can add the source address, the local export start time with its time-zone offset, or both to the first-page header or last-page footer. Both are off by default. For the source address shown in the preview or added to a header or footer, the extension removes the query string (after `?`) and fragment (after `#`). The domain and path remain visible and may identify the page or an account. Text and links printed from the webpage can still contain full addresses or other personal details.

## What stays on your device

| Data | How long it is kept and why |
| --- | --- |
| PDF and preview details | The extension temporarily stores the PDF, page title, source address, suggested filename, creation time, and technical print details in its local IndexedDB database. Opening the preview reads and deletes this record. If an export is interrupted before that happens, records older than 24 hours are removed the next time cleanup runs. |
| Open preview | The preview holds the PDF in memory so you can review it, adjust the filename, and save it. It also checks locally whether it can trim blank space from the last page. Closing the preview releases its copy. |
| Export status | Chrome session storage holds an operation ID, start time, and status for the selected tab so the extension can coordinate or cancel the export. The extension clears the entry during cleanup. If an export fails, the error message is kept there until the extension’s popup has shown it. Chrome also clears session storage when the browser session ends. |
| Preferences | Your language, header, and footer choices remain in extension-local storage between browser sessions. You can change them in Settings. The extension does not sync them to an account. |
| Saved PDFs | When you choose **Download PDF**, the extension offers a filename you can edit and saves to the location you select. Saved files remain there until you delete them. Removing the extension clears its own browser storage and leaves your saved PDFs in place. |

## Why Chrome asks for permissions

| Permission | What the extension uses it for |
| --- | --- |
| `activeTab` | Access the tab you select from the toolbar. The extension requests no standing access to all websites. |
| `scripting` | Run the editor and print preparation in that tab, then restore the page after use. |
| `debugger` | Measure the page and ask Chrome to print it to PDF. The extension attaches to the selected tab, including content from other sites embedded in the page, during export and detaches during cleanup. In embedded content it only sets how that content is printed. |
| `storage` | Remember your settings and keep track of an export in progress. |
| `downloads` | Save the PDF through Chrome’s download dialog if the system file picker is unavailable. |

## Sharing and external services

The extension does not send page content, URLs, PDFs, settings, or diagnostics to a conversion service, the developer, or any other third party. It does not sell user data or use it for advertising, analytics, or tracking.

If you follow a link to the project website, GitHub repository, Stripe donation page, or the extension’s review page in the Chrome Web Store, your browser connects to that destination under its own privacy policy. The extension does not attach your source page, PDF, or filename to those links. Stripe handles any payment details you choose to enter on its page.

## Chrome Web Store Limited Use

Save Web as PDF uses information obtained through Chrome APIs only to let you edit, preview, and save the webpage you select. Its use of that information complies with the Chrome Web Store User Data Policy, including the [Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

## Changes and contact

If our data practices change, we will update this policy and the Chrome Web Store disclosures before publishing the affected version. The current policy is available on the [project website](https://miengieh.com/save-web-as-pdf/privacy/).

For privacy questions, email [support@miengieh.com](mailto:support@miengieh.com). The developer receives what you choose to send. The extension does not automatically attach a webpage, PDF, or diagnostic log.
