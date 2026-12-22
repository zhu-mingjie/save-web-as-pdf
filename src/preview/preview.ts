import { takePdf } from "../shared/pdf-store";
import { createPdfDownloadFilename } from "../shared/filename";
import { initializeI18n, onLanguageChange, localizeDocument, userError, visibleError } from "../shared/i18n";
import { optimizeLastPageHeight, type LastPageOptimizationResult } from "./last-page-optimizer";

await initializeI18n().catch(() => undefined);
localizeDocument();
onLanguageChange(() => localizeDocument());

const filenameInput = document.querySelector<HTMLInputElement>("#filename")!;
const downloadButton = document.querySelector<HTMLButtonElement>("#download")!;
const preview = document.querySelector<HTMLEmbedElement>("#preview")!;
const status = document.querySelector<HTMLParagraphElement>("#status")!;
const source = document.querySelector<HTMLParagraphElement>("#source")!;
let objectUrl: string | null = null;
let pdfBlob: Blob | null = null;
const controller = new AbortController();
const cancelButton = document.querySelector<HTMLButtonElement>("#cancel-processing")!;
cancelButton.addEventListener("click", () => controller.abort());

async function load(): Promise<void> {
  const id = new URLSearchParams(location.search).get("id");
  if (!id) throw userError("errorPdfIdentifierMissing");
  const record = await takePdf(id);
  if (!record) throw userError("errorPreviewExpired");
  filenameInput.value = record.metadata.filename;
  source.textContent = record.metadata.url;
  source.title = record.metadata.url;
  console.info("PDF print diagnostics:", record.printDiagnostics);
  const result: Omit<LastPageOptimizationResult, "pdf"> & { pdf: Uint8Array | null } = record.optimizeLastPage === false
    ? { pdf: null, status: "unchanged" as const, reason: "pages-end-at-captured-range" }
    : await optimizeLastPageHeight(new Uint8Array(await record.blob.arrayBuffer()), { signal: controller.signal });
  controller.signal.throwIfAborted();
  console.info("Last-page height optimization:", {
    status: result.status,
    reason: result.reason,
    originalLastPageHeight: result.originalLastPageHeight,
    optimizedLastPageHeight: result.optimizedLastPageHeight
  });
  // Unchanged PDFs are shown and saved from the stored file, without copies.
  pdfBlob = result.pdf && result.status === "optimized" ? new Blob([result.pdf as BlobPart], { type: "application/pdf" }) : record.blob;
  objectUrl = URL.createObjectURL(pdfBlob);
  preview.src = objectUrl;
  preview.style.display = "block";
  status.hidden = true;
  downloadButton.disabled = false;
  cancelButton.hidden = true;
  if (result.status === "fallback" || result.reason === "no-safe-space-to-trim") {
    status.dataset.i18n = "optimizationUnchanged";
    localizeDocument(); status.hidden = false;
  }
}

// Chrome drops the filename passed to chrome.downloads.download() whenever another
// extension (typically a download manager) listens to downloads.onDeterminingFilename;
// the most recently installed listener wins, so the Save As dialog then shows the blob
// URL's UUID. The native save dialog takes the suggested name directly and is not
// routed through extension filename hooks, so it is the primary save path.
type SaveFilePicker = (options: {
  suggestedName: string;
  id?: string;
  startIn?: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}) => Promise<FileSystemFileHandle>;

async function saveWithFilePicker(blob: Blob, filename: string): Promise<"saved" | "canceled" | "unavailable"> {
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (typeof picker !== "function") return "unavailable";
  let handle: FileSystemFileHandle;
  try {
    handle = await picker.call(window, {
      suggestedName: filename,
      id: "save-web-as-pdf",
      startIn: "downloads",
      types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }]
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "canceled";
    console.warn("Native save dialog unavailable; using Chrome downloads.", error);
    return "unavailable";
  }
  const writable = await handle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => undefined);
    throw error;
  }
  return "saved";
}

let failed = false;
downloadButton.addEventListener("click", async () => {
  if (!objectUrl || !pdfBlob) return;
  downloadButton.disabled = true;
  if (failed) status.hidden = true;
  failed = false;
  const filename = createPdfDownloadFilename(filenameInput.value);
  try {
    const result = await saveWithFilePicker(pdfBlob, filename);
    if (result === "unavailable") await chrome.downloads.download({ url: objectUrl, filename, saveAs: true });
  } catch (error) {
    failed = true;
    status.hidden = false;
    status.textContent = visibleError(error, "errorDownloadFailed");
  } finally {
    downloadButton.disabled = false;
  }
});

window.addEventListener("beforeunload", () => {
  controller.abort();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
});

void load().catch((error: unknown) => {
  cancelButton.hidden = true;
  status.hidden = false;
  delete status.dataset.i18n;
  if (controller.signal.aborted) { status.dataset.i18n = "errorExportCanceled"; localizeDocument(); }
  else status.textContent = visibleError(error);
});
