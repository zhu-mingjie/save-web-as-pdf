import type { RuntimeRequest } from "../shared/messages";
import { initializeI18n, visibleError } from "../shared/i18n";
import { cleanupPage, freezeViewportSizes, preparePage } from "./page-preparer";

declare global {
  interface Window {
    __swpPageAgentInstalled?: boolean;
  }
}

let preparationController: AbortController | null = null;

if (!window.__swpPageAgentInstalled) {
  window.__swpPageAgentInstalled = true;
  chrome.runtime.onMessage.addListener((message: RuntimeRequest, _sender, sendResponse) => {
    if (message.type === "PREPARE_PAGE") {
      preparationController?.abort();
      preparationController = new AbortController();
      const signal = preparationController.signal;
      initializeI18n().then(() => preparePage(signal, message.decorations))
        .then((data) => sendResponse({ ok: true, data }))
        .catch((error: unknown) =>
          sendResponse({ ok: false, error: visibleError(error) })
        );
      return true;
    }
    if (message.type === "CANCEL_PAGE_PREPARATION") {
      preparationController?.abort();
      preparationController = null;
      cleanupPage()
        .then(() => sendResponse({ ok: true }))
        .catch((error: unknown) =>
          sendResponse({ ok: false, error: visibleError(error) })
        );
      return true;
    }
    if (message.type === "PIN_VIEWPORT_SIZES") {
      try {
        sendResponse({ ok: true, data: freezeViewportSizes() });
      } catch (error) {
        sendResponse({ ok: false, error: visibleError(error) });
      }
      return undefined;
    }
    if (message.type === "CLEANUP_PAGE") {
      preparationController?.abort();
      preparationController = null;
      cleanupPage()
        .then(() => sendResponse({ ok: true }))
        .catch((error: unknown) =>
          sendResponse({ ok: false, error: visibleError(error) })
        );
      return true;
    }
    return undefined;
  });
}
