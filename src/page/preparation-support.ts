// Shared helpers for page preparation: cancellation, timing, temporary
// changes recorded for cleanup, and waiting for resources and layout.
import {
  LAYOUT_RESTLESS_MS,
  LAYOUT_STABILITY_SAMPLE_MS,
  LAYOUT_STABILITY_TOLERANCE_PX,
  LAYOUT_STABLE_SAMPLE_COUNT,
  PREPARATION_TIMEOUT_MS
} from "../shared/constants";
import { userError } from "../shared/i18n";
import { pageMetrics } from "../shared/page-metrics";
import type { PagePreparationState } from "./page-state";

export const HIDDEN_ATTRIBUTE = "data-swp-hidden";

export interface StabilityResult {
  stable: boolean;
  stableSamples: number;
}

export function throwIfCanceled(signal: AbortSignal): void {
  if (signal.aborted) throw userError("errorExportCanceled");
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(userError("errorExportCanceled"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// The next painted frame, or a delay where the tab paints none. Returns whether
// there was one.
export async function nextFrame(signal: AbortSignal, limitMs = 60): Promise<boolean> {
  throwIfCanceled(signal);
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => done(false), limitMs);
    const frame = requestAnimationFrame(() => done(true));
    function done(painted: boolean) { clearTimeout(timer); cancelAnimationFrame(frame); resolve(painted); }
  });
}

export async function yieldToBrowser(signal: AbortSignal): Promise<void> {
  throwIfCanceled(signal);
  const schedulerApi = (globalThis as typeof globalThis & { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (schedulerApi?.yield) {
    await schedulerApi.yield();
    return;
  }
  await sleep(0, signal);
}

export async function withTimeout<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T | undefined> {
  return Promise.race([promise, sleep(ms, signal).then(() => undefined)]);
}

export function remainingPreparationTime(startedAt: number): number {
  return Math.max(0, PREPARATION_TIMEOUT_MS - (performance.now() - startedAt));
}

export function throwIfPreparationTimedOut(startedAt: number): void {
  if (remainingPreparationTime(startedAt) <= 0) {
    throw userError("errorPreparationTimeout");
  }
}

export function elementDocumentBottom(element: Element): number {
  const rect = element.getBoundingClientRect();
  return Math.max(0, rect.bottom + window.scrollY);
}

export function applyTemporaryStyle(
  state: PagePreparationState,
  element: HTMLElement,
  property: string,
  value: string
): void {
  let change = state.styleChanges.find(element, property);
  if (!change) {
    change = {
      element,
      property,
      originalValue: element.style.getPropertyValue(property),
      originalPriority: element.style.getPropertyPriority(property),
      appliedValue: "",
      appliedPriority: "important",
      hadStyle: element.hasAttribute("style")
    };
    state.styleChanges.add(property, change);
  }
  element.style.setProperty(property, value, "important");
  // As the browser writes it (rounded or simplified): cleanup only undoes a
  // value that is still there.
  change.appliedValue = element.style.getPropertyValue(property);
}

export function applyTemporaryAttribute(
  state: PagePreparationState,
  element: Element,
  name: string,
  value: string
): void {
  const existing = state.attributeChanges.find(element, name);
  if (existing) {
    element.setAttribute(name, value);
    existing.appliedValue = value;
    return;
  }
  state.attributeChanges.add(name, { element, name, originalValue: element.getAttribute(name), appliedValue: value });
  element.setAttribute(name, value);
}

// Takes an element out of the export. Scripts that write the element's own style
// again do not bring it back, because a rule of ours hides it as well.
export function hideTemporarily(state: PagePreparationState, element: HTMLElement): void {
  applyTemporaryAttribute(state, element, HIDDEN_ATTRIBUTE, "");
  applyTemporaryStyle(state, element, "display", "none");
}

export function imagesInRoots(roots: ParentNode[]): HTMLImageElement[] {
  return Array.from(new Set(roots.flatMap((root) => Array.from(root.querySelectorAll<HTMLImageElement>("img")))));
}

export function eagerLoadImages(state: PagePreparationState, roots: ParentNode[]): void {
  for (const image of imagesInRoots(roots)) {
    applyTemporaryAttribute(state, image, "loading", "eager");
  }
}

const WAITING_ADDRESS = ["src", "lazySrc", "original", "lazy", "actualsrc", "originalSrc", "echo", "url"];
const WAITING_SET = ["srcset", "lazySrcset"];

// Images whose own script did not get to them while the page was scrolled
// through still keep their address in a data attribute. Where that turns out to
// be no image, the page's own one stays.
export function loadWaitingImages(state: PagePreparationState, roots: ParentNode[]): void {
  for (const image of imagesInRoots(roots)) {
    if (!image.complete || (image.naturalWidth > 1 && !image.currentSrc.startsWith("data:"))) continue;
    const kept = (names: string[]) => names.map((name) => image.dataset[name]?.trim())
      .find((value) => value && /[/.]/.test(value) && value !== image.currentSrc);
    const address = kept(WAITING_ADDRESS);
    const set = kept(WAITING_SET);
    const before = { src: image.getAttribute("src"), srcset: image.getAttribute("srcset") };
    if (address && !/\s/.test(address)) applyTemporaryAttribute(state, image, "src", address);
    if (set) applyTemporaryAttribute(state, image, "srcset", set);
    if (!address && !set) continue;
    image.addEventListener("error", () => {
      for (const [name, value] of Object.entries(before)) {
        if (value === null) image.removeAttribute(name);
        else if (image.getAttribute(name) !== value) image.setAttribute(name, value);
      }
    }, { once: true });
  }
}

export async function waitForResources(roots: ParentNode[], signal: AbortSignal, timeoutMs: number): Promise<boolean> {
  const fonts = "fonts" in document ? document.fonts.ready.then(() => undefined) : Promise.resolve();
  const images = imagesInRoots(roots)
    .filter((image) => !image.complete)
    .map(
      (image) =>
        new Promise<void>((resolve) => {
          image.addEventListener("load", () => resolve(), { once: true });
          image.addEventListener("error", () => resolve(), { once: true });
        })
    );
  const completed = await withTimeout(Promise.all([fonts, ...images]).then(() => true), timeoutMs, signal);
  throwIfCanceled(signal);
  return completed !== true;
}

// Calls for help once when the page does not settle by itself.
export async function waitForStableLayout(signal: AbortSignal, timeoutMs: number, onRestless: () => void): Promise<StabilityResult> {
  const startedAt = performance.now();
  let previous = pageMetrics();
  let stableSamples = 0;
  let restless = false;
  while (performance.now() - startedAt < timeoutMs) {
    if (!restless && performance.now() - startedAt >= LAYOUT_RESTLESS_MS) { restless = true; onRestless(); }
    await sleep(LAYOUT_STABILITY_SAMPLE_MS, signal);
    const current = pageMetrics();
    const stable =
      Math.abs(current.width - previous.width) <= LAYOUT_STABILITY_TOLERANCE_PX &&
      Math.abs(current.height - previous.height) <= LAYOUT_STABILITY_TOLERANCE_PX;
    stableSamples = stable ? stableSamples + 1 : 0;
    if (stableSamples >= LAYOUT_STABLE_SAMPLE_COUNT) {
      return { stable: true, stableSamples };
    }
    previous = current;
  }
  return { stable: false, stableSamples };
}
