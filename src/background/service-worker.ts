import type { ExportStatus, MessageResponse, PrepareResponse, RuntimeRequest } from "../shared/messages";
import { EXPORT_ERROR_PREFIX, EXPORT_SESSION_PREFIX } from "../shared/constants";
import { createLiveSourcePageMetadata } from "../shared/filename";
import { initializeI18n, t, userError, UserFacingError, visibleError } from "../shared/i18n";
import { loadCatalog } from "../shared/catalogs";
import { isLocale } from "../shared/locales";
import { readSettings, exportTimestamp, type ExportDecorations } from "../shared/settings";
import { deleteExpiredPdfs, deletePdf, putPdf } from "../shared/pdf-store";
import type { ExportMode, ExportSession, PrepareResult, SourcePageMetadata } from "../shared/types";
import { DebuggerSession } from "./debugger-session";
import { generatePdf } from "./pdf-generator";

// Exports this worker is running. A stored session that is not listed here was
// left behind by a worker that stopped.
const activeOperations = new Set<string>();
let popupPorts = 0;
const POPUP_URL = chrome.runtime.getURL("popup/popup.html");

function friendlyError(error: unknown): string {
  if (error instanceof UserFacingError) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  if (/Cannot access|Cannot attach to this target|Missing host permission|chrome:\/\/|Chrome Web Store|extensions gallery/i.test(message)) {
    return t("errorRestrictedPage");
  }
  if (/Another debugger|target is already attached/i.test(message)) {
    return t("errorDebuggerBusy");
  }
  return visibleError(error);
}

function exportSessionKey(tabId: number): string {
  return `${EXPORT_SESSION_PREFIX}${tabId}`;
}

async function getExportSession(tabId: number): Promise<ExportSession | undefined> {
  const key = exportSessionKey(tabId);
  const session = (await chrome.storage.session.get(key))[key] as ExportSession | undefined;
  return session && activeOperations.has(session.operationId) ? session : undefined;
}

// Keeps a failure for the popup, which may have been closed or reopened since
// it asked for the export. Without an open popup the toolbar icon shows it.
async function keepError(tabId: number, error: string): Promise<void> {
  await chrome.storage.session.set({ [`${EXPORT_ERROR_PREFIX}${tabId}`]: error });
  if (popupPorts > 0) return;
  await chrome.action.setBadgeBackgroundColor({ tabId, color: "#b3261e" });
  await chrome.action.setBadgeText({ tabId, text: "!" });
}

async function exportStatus(tabId: number): Promise<ExportStatus> {
  const session = await getExportSession(tabId);
  const key = `${EXPORT_ERROR_PREFIX}${tabId}`;
  const error = (await chrome.storage.session.get(key))[key] as string | undefined;
  if (error) {
    await chrome.storage.session.remove(key);
    await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => undefined);
  }
  return { running: !!session, canceling: session?.status === "canceling", error };
}

async function beginExportSession(tabId: number): Promise<string> {
  const key = exportSessionKey(tabId);
  if (await getExportSession(tabId)) throw userError("errorExportAlreadyRunning");

  const operationId = crypto.randomUUID();
  activeOperations.add(operationId);
  const session: ExportSession = { operationId, status: "running", startedAt: Date.now() };
  await chrome.storage.session.set({ [key]: session });

  // Confirm ownership so near-simultaneous requests cannot both enter the critical section.
  if ((await getExportSession(tabId))?.operationId !== operationId) {
    activeOperations.delete(operationId);
    throw userError("errorExportRace");
  }
  return operationId;
}

async function exportWasCanceled(tabId: number, operationId: string): Promise<boolean> {
  const session = await getExportSession(tabId);
  return session?.operationId !== operationId || session.status === "canceling";
}

async function assertExportActive(tabId: number, operationId: string): Promise<void> {
  if (await exportWasCanceled(tabId, operationId)) throw userError("errorExportCanceled");
}

async function endExportSession(tabId: number, operationId: string): Promise<void> {
  const key = exportSessionKey(tabId);
  if ((await getExportSession(tabId))?.operationId === operationId) {
    await chrome.storage.session.remove(key);
  }
  activeOperations.delete(operationId);
}

async function injectFile(tabId: number, file: string): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: [file] });
}

async function sendToTab<T>(tabId: number, message: RuntimeRequest): Promise<T> {
  return (await chrome.tabs.sendMessage(tabId, message)) as T;
}

const PAGE_AGENT = "page/page-agent.js";
// A frame is taken out when it is added, and emptied when it is added again.
const PRINT_ATTEMPTS = 3;

// Chrome refuses a page that holds a frame of another extension, such as the menu
// of a password manager. The page agent takes these frames out for the export.
async function attachDebugger(tabId: number, session: DebuggerSession): Promise<void> {
  try {
    await session.attach();
    return;
  } catch (error) {
    const response = await injectFile(tabId, PAGE_AGENT)
      .then(() => sendToTab<MessageResponse<number>>(tabId, { type: "TAKE_OUT_FOREIGN_FRAMES" }))
      .catch(() => undefined);
    if (!response?.ok || !response.data) throw error;
  }
  // The browser learns a moment after the page that they are gone. Some extensions
  // try to add them again right away, which would end the session.
  for (let attempt = 1; ; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      await session.attach();
      return;
    } catch (error) {
      if (attempt >= 10) throw error;
    }
  }
}

async function prepareTab(tabId: number, decorations: ExportDecorations): Promise<PrepareResult> {
  await injectFile(tabId, PAGE_AGENT);
  const response = await sendToTab<PrepareResponse>(tabId, { type: "PREPARE_PAGE", decorations });
  if (!response.ok || !response.data) {
    throw response.ok ? userError("errorMissingDimensions") : new UserFacingError(response.error);
  }
  return response.data;
}

async function cleanupTab(tabId: number): Promise<void> {
  try {
    await sendToTab(tabId, { type: "CLEANUP_PAGE" });
  } catch {
    // The tab may have closed or navigated.
  }
}

async function finishEditor(tabId: number): Promise<void> {
  try {
    await sendToTab(tabId, { type: "EDITOR_FINISH" });
  } catch {
    // The tab may have closed or navigated.
  }
}

async function hideEditorForExport(tabId: number): Promise<void> {
  const response = await sendToTab<MessageResponse>(tabId, { type: "EDITOR_HIDE_FOR_EXPORT" });
  if (!response.ok) throw new UserFacingError(response.error);
}

async function cancelExport(tabId: number): Promise<boolean> {
  const key = exportSessionKey(tabId);
  const session = await getExportSession(tabId);
  if (!session) return false;

  await chrome.storage.session.set({ [key]: { ...session, status: "canceling" } satisfies ExportSession });
  await Promise.allSettled([
    sendToTab(tabId, { type: "CANCEL_PAGE_PREPARATION" }),
    chrome.debugger.detach({ tabId })
  ]);
  return true;
}

async function exportTab(tabId: number, mode: ExportMode, capturedMetadata: SourcePageMetadata): Promise<void> {
  const startedAt = Date.now();
  const operationId = await beginExportSession(tabId);
  let touchesPage = false;
  let pendingPdfId: string | undefined;
  let previewTabId: number | undefined;
  const debuggerSession = new DebuggerSession(tabId, () => void cancelExport(tabId).catch(() => undefined));
  try {
    await assertExportActive(tabId, operationId);
    const settings = await readSettings();
    const decorations: ExportDecorations = { header: settings.header, footer: settings.footer, timestamp: exportTimestamp(startedAt) };
    if (settings.header !== "none" || settings.footer !== "none") {
      const response = await fetch(chrome.runtime.getURL("fonts/NotoSans-Regular.ttf"));
      if (!response.ok) throw new Error("metadata-font-resource");
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      decorations.fontBase64 = btoa(binary);
    }
    await assertExportActive(tabId, operationId);
    // A tab in the background paints no frames and slows its timers down, so
    // preparation would stall as soon as the user switches tabs.
    touchesPage = true;
    await attachDebugger(tabId, debuggerSession);
    await debuggerSession.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => undefined);
    await assertExportActive(tabId, operationId);
    const page = await prepareTab(tabId, decorations);
    await assertExportActive(tabId, operationId);
    const metadata = createLiveSourcePageMetadata(capturedMetadata, page.title, page.url);
    if (mode === "edit") await hideEditorForExport(tabId);
    const print = () => generatePdf(tabId, page, {
      pinViewportSizes: async () => {
        const response = await sendToTab<{ ok: boolean; data?: number; error?: string }>(tabId, { type: "PIN_VIEWPORT_SIZES" });
        if (!response?.ok) throw new UserFacingError(response?.error ?? "");
        return response.data ?? 0;
      },
      horizontalOverflow: async (action) => {
        const response = await sendToTab<{ ok: boolean; data?: unknown; error?: string }>(tabId, { type: "HORIZONTAL_OVERFLOW", action });
        if (!response?.ok) throw new UserFacingError(response?.error ?? "");
        return response.data;
      }
    }, debuggerSession);
    // Chrome ends the session when another extension adds a frame to the page. The
    // page agent takes that out at once, and the page is printed once more.
    let printed: Awaited<ReturnType<typeof print>> | undefined;
    for (let attempt = 1; !printed; attempt += 1) {
      await attachDebugger(tabId, debuggerSession);
      printed = await print().catch(async (error: unknown) => {
        const isCanceled = await exportWasCanceled(tabId, operationId) || debuggerSession.canceled;
        if (isCanceled || !debuggerSession.lost || attempt >= PRINT_ATTEMPTS) throw error;
        return undefined;
      });
    }
    const { pdf, optimizeLastPage, diagnostics } = printed;
    await assertExportActive(tabId, operationId);
    const id = crypto.randomUUID();
    pendingPdfId = id;
    await putPdf({
      id,
      blob: new Blob([pdf as BlobPart], { type: "application/pdf" }),
      metadata,
      optimizeLastPage,
      printDiagnostics: diagnostics,
      createdAt: Date.now()
    });
    await assertExportActive(tabId, operationId);
    const previewTab = await chrome.tabs.create({ url: chrome.runtime.getURL(`preview/preview.html?id=${encodeURIComponent(id)}`) });
    previewTabId = previewTab.id;
    if (await exportWasCanceled(tabId, operationId)) {
      if (previewTab.id !== undefined) await chrome.tabs.remove(previewTab.id).catch(() => undefined);
      throw userError("errorExportCanceled");
    }
    pendingPdfId = undefined;
    void deleteExpiredPdfs().catch(() => undefined);
  } catch (error) {
    // A print that the debugging bar interrupts fails before the cancel is stored.
    if (await exportWasCanceled(tabId, operationId) || debuggerSession.canceled) throw userError("errorExportCanceled");
    if (mode === "full") await keepError(tabId, friendlyError(error)).catch(() => undefined);
    throw error;
  } finally {
    try {
      await debuggerSession.detach();
      if (pendingPdfId) await deletePdf(pendingPdfId).catch(() => undefined);
      if (touchesPage) await cleanupTab(tabId);
      // A cancel arriving during source cleanup must also stop a preview that
      // was just opened; closing its document aborts its worker and revokes URLs.
      if (previewTabId !== undefined && await exportWasCanceled(tabId, operationId)) {
        await chrome.tabs.remove(previewTabId).catch(() => undefined);
        throw userError("errorExportCanceled");
      }
      // After a failed or canceled export the editor stays open with its edits.
      if (mode === "edit" && previewTabId !== undefined) await finishEditor(tabId);
    } finally {
      await endExportSession(tabId, operationId);
    }
  }
}

async function startEditor(tabId: number, metadata: SourcePageMetadata): Promise<void> {
  await injectFile(tabId, "editor/editor.js");
  const response = await sendToTab<MessageResponse>(tabId, { type: "EDITOR_START", metadata });
  if (!response.ok) throw new UserFacingError(response.error);
}

function isPopupSender(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id && sender.url === POPUP_URL;
}

function isContentScriptSender(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id && sender.tab?.id !== undefined;
}

function isRuntimeRequest(value: unknown): value is RuntimeRequest {
  if (!value || typeof value !== "object") return false;
  return typeof (value as { type?: unknown }).type === "string";
}

chrome.runtime.onInstalled.addListener(() => void deleteExpiredPdfs().catch(() => undefined));

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "export-keepalive" || port.sender?.id !== chrome.runtime.id) return;
  if (port.sender.url === POPUP_URL) {
    popupPorts += 1;
    port.onDisconnect.addListener(() => { popupPorts -= 1; });
  }
  port.onMessage.addListener(() => void chrome.runtime.getPlatformInfo());
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  const run = async (): Promise<MessageResponse<unknown>> => {
    try {
      if (!isRuntimeRequest(message)) throw new Error("Invalid request.");
      // Content scripts cannot read extension files; serve them one catalog.
      if (message.type === "GET_CATALOG") {
        if (sender.id !== chrome.runtime.id || !isLocale(message.locale)) throw new Error("Invalid catalog request.");
        return { ok: true, data: await loadCatalog(message.locale) };
      }
      await initializeI18n();
      if (message.type === "START_EXPORT") {
        if (!isPopupSender(sender)) throw new Error("Export requests must come from the extension popup.");
        await exportTab(message.tabId, "full", message.metadata);
        return { ok: true };
      }
      if (message.type === "EXPORT_STATUS") {
        if (!isPopupSender(sender)) throw new Error("Status requests must come from the extension popup.");
        return { ok: true, data: await exportStatus(message.tabId) };
      }
      if (message.type === "START_EDITOR") {
        if (!isPopupSender(sender)) throw new Error("Editor requests must come from the extension popup.");
        await startEditor(message.tabId, message.metadata);
        return { ok: true };
      }
      if (message.type === "EDIT_SAVE_REQUEST") {
        if (!isContentScriptSender(sender)) throw new Error("Edit requests must come from the source page.");
        await exportTab(sender.tab!.id!, "edit", message.metadata);
        return { ok: true };
      }
      if (message.type === "CANCEL_EXPORT") {
        const tabId = isContentScriptSender(sender) ? sender.tab!.id : isPopupSender(sender) ? message.tabId : undefined;
        if (tabId === undefined) throw userError("errorCancelUnavailable");
        await cancelExport(tabId);
        return { ok: true };
      }
      return { ok: false, error: "Unknown request." };
    } catch (error) {
      return { ok: false, error: friendlyError(error) };
    }
  };
  void run().then(sendResponse);
  return true;
});
