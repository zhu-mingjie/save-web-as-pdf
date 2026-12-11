import { formatMessage, loadCatalog, type Catalog } from "./catalogs";
import { localeDirection, localeTag, resolveLocale, type LocaleCode } from "./locales";
import { readSettings, SETTINGS_KEY, normalizeSettings, type Language } from "./settings";
export type MessageSubstitutions = string | string[];

let locale: LocaleCode = "en";
let activeCatalog: Catalog | undefined;
let englishCatalog: Catalog | undefined;
let revision = 0;
const listeners = new Set<() => void>();

function browserLanguage(): string {
  try {
    return chrome.i18n.getUILanguage();
  } catch {
    return "en";
  }
}

// "auto" follows Chrome's interface language through resolveLocale.
export function resolveLanguage(language: Language): LocaleCode {
  return language === "auto" ? resolveLocale(browserLanguage()) : language;
}

async function applyLanguage(language: Language, expectedRevision: number): Promise<boolean> {
  const next = resolveLanguage(language);
  const [english, active] = await Promise.all([
    loadCatalog("en"),
    next === "en" ? undefined : loadCatalog(next)
  ]);
  if (expectedRevision !== revision) return false;
  englishCatalog = english;
  activeCatalog = active ?? english;
  locale = next;
  return true;
}

export async function initializeI18n(): Promise<void> {
  watchLanguage();
  const current = revision;
  const settings = await readSettings();
  if (revision !== current) return;
  await applyLanguage(settings.language, current);
}

export function onLanguageChange(listener: () => void): void { listeners.add(listener); }
let watching = false;
function watchLanguage(): void {
  if (watching) return;
  watching = true;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[SETTINGS_KEY]) return;
    revision += 1;
    const current = revision;
    applyLanguage(normalizeSettings(changes[SETTINGS_KEY].newValue).language, current)
      .then((applied) => {
        if (applied) for (const listener of listeners) listener();
      })
      .catch((error: unknown) => console.error("Save Web as PDF could not load the interface language", error));
  });
}

export function currentLocale(): LocaleCode {
  return locale;
}

export class UserFacingError extends Error {}

export function t(key: string, substitutions?: MessageSubstitutions): string {
  const entry = activeCatalog?.[key] ?? englishCatalog?.[key];
  if (entry) return formatMessage(entry, substitutions);
  // Catalog loading failed: fall back to Chrome's own locale selection.
  try {
    const native = chrome.i18n.getMessage(key, substitutions);
    if (native) return native;
  } catch {
    // chrome.i18n is unavailable in this context.
  }
  return "The PDF could not be generated.";
}

export function userError(key: string, substitutions?: MessageSubstitutions): UserFacingError {
  return new UserFacingError(t(key, substitutions));
}

export function visibleError(error: unknown, fallbackKey = "errorPdfCouldNotBeGenerated"): string {
  if (error instanceof UserFacingError && error.message) return error.message;
  console.error("Save Web as PDF internal error", error);
  return t(fallbackKey);
}

// Language and direction apply to the extension's own interface only: the
// document of an extension page, or the host element of a shadow root that the
// extension adds to a webpage. The webpage's own direction is never changed.
export function localizeDocument(root: ParentNode = document): void {
  const tag = localeTag(locale);
  const direction = localeDirection(locale);
  if (root === document) {
    document.documentElement.lang = tag;
    document.documentElement.dir = direction;
  } else if (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
    root.host.setAttribute("lang", tag);
    root.host.setAttribute("dir", direction);
  }
  for (const element of Array.from(root.querySelectorAll<HTMLElement>("[data-i18n]"))) {
    element.textContent = t(element.dataset.i18n!);
  }
  for (const element of Array.from(root.querySelectorAll<HTMLElement>("[data-i18n-title]"))) {
    element.title = t(element.dataset.i18nTitle!);
  }
  for (const element of Array.from(root.querySelectorAll<HTMLElement>("[data-i18n-aria-label]"))) {
    element.setAttribute("aria-label", t(element.dataset.i18nAriaLabel!));
    if (!element.dataset.i18nTitle) element.title = t(element.dataset.i18nAriaLabel!);
  }
}
