import type { LocaleCode } from "./locales";
import type { MessageResponse } from "./messages";

export interface MessageEntry {
  message: string;
  placeholders?: Record<string, { content: string }>;
}
export type Catalog = Record<string, MessageEntry>;

// Catalogs are read from `_locales` when needed instead of being bundled into
// every script. Extension pages and the service worker read the files directly;
// content scripts run with the webpage's origin, which cannot read extension
// files, so they ask the service worker for the catalog.
const cache = new Map<LocaleCode, Promise<Catalog>>();

function inExtensionOrigin(): boolean {
  return typeof location !== "undefined" && location.protocol === "chrome-extension:";
}

async function readCatalog(locale: LocaleCode): Promise<Catalog> {
  if (inExtensionOrigin()) {
    const response = await fetch(chrome.runtime.getURL(`_locales/${locale}/messages.json`));
    if (!response.ok) throw new Error(`catalog-unavailable:${locale}`);
    return (await response.json()) as Catalog;
  }
  const response = (await chrome.runtime.sendMessage({ type: "GET_CATALOG", locale })) as MessageResponse<Catalog>;
  if (!response?.ok || !response.data) throw new Error(`catalog-unavailable:${locale}`);
  return response.data;
}

export function loadCatalog(locale: LocaleCode): Promise<Catalog> {
  let pending = cache.get(locale);
  if (!pending) {
    pending = readCatalog(locale);
    cache.set(locale, pending);
    pending.catch(() => cache.delete(locale));
  }
  return pending;
}

export function formatMessage(entry: MessageEntry, substitutions: string | string[] = []): string {
  const values = typeof substitutions === "string" ? [substitutions] : substitutions;
  return entry.message.replace(/\$([a-z][a-z0-9_]*)\$/gi, (_, name: string) => {
    const definition = entry.placeholders?.[name.toLowerCase()];
    return definition?.content.replace(/\$(\d+)/g, (_match, index: string) => values[Number(index) - 1] ?? "") ?? "";
  }).replace(/\$\$/g, "$");
}
