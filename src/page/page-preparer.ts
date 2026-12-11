import {
  LAYOUT_STABILITY_SAMPLE_MS,
  LAYOUT_STABILITY_TIMEOUT_MS,
  LAYOUT_STABILITY_TOLERANCE_PX,
  LAYOUT_STABLE_SAMPLE_COUNT,
  MAX_CAPTURE_GROWTH_RATIO,
  MAX_CAPTURE_GROWTH_VIEWPORTS,
  MAX_PAGE_HEIGHT_PX,
  MAX_SCROLL_ITERATIONS,
  FEED_IDLE_SCROLL_STEPS,
  FEED_MAX_CAPTURE_VIEWPORTS,
  FEED_SCROLL_TIME_BUDGET_MS,
  TRAILING_BLANK_KEPT_PX,
  PREPARATION_TIMEOUT_MS,
  RESOURCE_WAIT_TIMEOUT_MS
} from "../shared/constants";
import type {
  CaptureMode,
  PageMetrics,
  PreparationDiagnostics,
  PreparationStopReason,
  PrepareResult
} from "../shared/types";
import type { PagePreparationState } from "./page-state";
import { t, userError } from "../shared/i18n";
import { hasPageState, peekPageState, setPageState, takePageState } from "./page-state";
import { defaultCaptureMode, extractZhihuAnswerId, hasViewportUnitToken } from "./capture-rules";
import { addDecorations } from "./decorations";
import type { ExportDecorations } from "../shared/settings";
import { pageMetrics } from "../shared/page-metrics";
import { paintedContentBottom } from "./content-bounds";
import { FeedRecorder } from "./feed-capture";

const VIEWPORT_LAYOUT_PROPERTIES = [
  "height",
  "min-height",
  "max-height",
  "block-size",
  "min-block-size",
  "max-block-size",
  "flex-basis",
  "padding-top",
  "padding-bottom",
  "padding-block-start",
  "padding-block-end",
  "margin-top",
  "margin-bottom",
  "margin-block-start",
  "margin-block-end",
  "row-gap",
  "top",
  "bottom",
  "inset-block-start",
  "inset-block-end",
  // Widths from viewport-height units grow with the paper height when printed;
  // Chrome then lays the whole page out wider and scales it down.
  "width",
  "min-width",
  "max-width",
  "inline-size",
  "min-inline-size",
  "max-inline-size",
  "left",
  "right",
  "inset-inline-start",
  "inset-inline-end",
  "margin-left",
  "margin-right",
  "padding-left",
  "padding-right",
  "column-gap"
] as const;

interface CapturePlan {
  mode: CaptureMode;
  label: string;
  resourceRoots: ParentNode[];
  scrollTarget: Element | null;
  hiddenBranches: number;
}

interface ScrollResult {
  stopReason: PreparationStopReason;
  observedGrowth: number;
  scrollSteps: number;
}

interface StabilityResult {
  stable: boolean;
  stableSamples: number;
  metrics: PageMetrics;
}

interface FreezeResult {
  frozen: number;
  forcedPageBreaksNeutralized: number;
  inaccessibleStyleSheets: number;
}

const FORCED_PAGE_BREAK_PROPERTIES = [
  "break-before",
  "break-after",
  "page-break-before",
  "page-break-after"
] as const;
const FORCED_PAGE_BREAK_VALUES = new Set(["always", "page", "left", "right", "recto", "verso"]);

function throwIfCanceled(signal: AbortSignal): void {
  if (signal.aborted) throw userError("errorExportCanceled");
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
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

async function yieldToBrowser(signal: AbortSignal): Promise<void> {
  throwIfCanceled(signal);
  const schedulerApi = (globalThis as typeof globalThis & { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (schedulerApi?.yield) {
    await schedulerApi.yield();
    return;
  }
  await sleep(0, signal);
}

async function withTimeout<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T | undefined> {
  return Promise.race([promise, sleep(ms, signal).then(() => undefined)]);
}

function remainingPreparationTime(startedAt: number): number {
  return Math.max(0, PREPARATION_TIMEOUT_MS - (performance.now() - startedAt));
}

function throwIfPreparationTimedOut(startedAt: number): void {
  if (remainingPreparationTime(startedAt) <= 0) {
    throw userError("errorPreparationTimeout");
  }
}

function elementDocumentBottom(element: Element): number {
  const rect = element.getBoundingClientRect();
  return Math.max(0, rect.bottom + window.scrollY);
}

function applyTemporaryStyle(
  state: PagePreparationState,
  element: HTMLElement,
  property: string,
  value: string
): void {
  const existing = state.styleChanges.find((change) => change.element === element && change.property === property);
  if (existing) {
    element.style.setProperty(property, value, "important");
    existing.appliedValue = value;
    return;
  }
  state.styleChanges.push({
    element,
    property,
    originalValue: element.style.getPropertyValue(property),
    originalPriority: element.style.getPropertyPriority(property),
    appliedValue: value,
    appliedPriority: "important"
  });
  element.style.setProperty(property, value, "important");
}

function applyTemporaryAttribute(
  state: PagePreparationState,
  element: Element,
  name: string,
  value: string
): void {
  const existing = state.attributeChanges.find((change) => change.element === element && change.name === name);
  if (existing) {
    element.setAttribute(name, value);
    existing.appliedValue = value;
    return;
  }
  state.attributeChanges.push({ element, name, originalValue: element.getAttribute(name), appliedValue: value });
  element.setAttribute(name, value);
}

function valueReferencesViewportUnit(
  value: string, element: Element, seen = new Set<string>(), includePercentages = false
): boolean {
  if (hasViewportUnitToken(value) || (includePercentages && value.includes("%"))) return true;
  const variablePattern = /var\(\s*(--[\w-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = variablePattern.exec(value))) {
    const variable = match[1]!;
    if (seen.has(variable)) continue;
    seen.add(variable);
    const resolved = getComputedStyle(element).getPropertyValue(variable);
    if (resolved && valueReferencesViewportUnit(resolved, element, seen, includePercentages)) return true;
  }
  return false;
}

function freezeDeclaration(
  state: PagePreparationState,
  element: Element,
  declaration: CSSStyleDeclaration,
  freezeRootPercentages = false
): number {
  if (!(element instanceof HTMLElement)) return 0;
  const computed = getComputedStyle(element);
  let frozen = 0;
  for (const property of VIEWPORT_LAYOUT_PROPERTIES) {
    const declared = declaration.getPropertyValue(property);
    // Wikipedia uses html/body height:100%. Once metadata becomes their sibling,
    // that height must not be resolved again against each PDF sheet's height.
    const includePercentages = freezeRootPercentages &&
      (element === document.documentElement || element === document.body) &&
      /^(?:min-|max-)?(?:height|block-size)$/.test(property);
    if (!declared || !valueReferencesViewportUnit(declared, element, new Set(), includePercentages)) continue;
    const resolved = computed.getPropertyValue(property).trim();
    if (!/^-?(?:\d*\.)?\d+px$/i.test(resolved)) continue;
    const numeric = Number.parseFloat(resolved);
    if (!Number.isFinite(numeric) || numeric < 0) continue;
    applyTemporaryStyle(state, element, property, resolved);
    frozen += 1;
  }
  return frozen;
}

function neutralizeForcedPageBreaks(
  state: PagePreparationState,
  element: Element,
  declaration: CSSStyleDeclaration
): number {
  if (!(element instanceof HTMLElement)) return 0;
  let neutralized = 0;
  for (const property of FORCED_PAGE_BREAK_PROPERTIES) {
    const value = declaration.getPropertyValue(property).trim().toLowerCase();
    if (!FORCED_PAGE_BREAK_VALUES.has(value)) continue;
    applyTemporaryStyle(state, element, property, "auto");
    neutralized += 1;
  }
  return neutralized;
}

// When anything in the printed layout reaches past the paper width (content
// that the screen layout clips or keeps narrower), Chrome lays the whole page
// out up to 1.5 times wider and scales it down, leaving the lower part of the
// sheet blank. A page that fits the viewport on screen gets its horizontal
// overflow clipped at the root and body, which changes nothing on screen.
// Both are needed: overflow set on the body alone moves to the viewport.
function clipPrintOnlyHorizontalOverflow(state: PagePreparationState): boolean {
  const body = document.body;
  if (!body || pageMetrics().width > document.documentElement.clientWidth + 2) return false;
  applyTemporaryStyle(state, document.documentElement, "overflow-x", "clip");
  applyTemporaryStyle(state, body, "overflow-x", "clip");
  return true;
}

async function freezeViewportDependentSizing(
  state: PagePreparationState,
  signal: AbortSignal,
  startedAt: number,
  freezeRootPercentages: boolean
): Promise<FreezeResult> {
  let frozen = 0;
  let forcedPageBreaksNeutralized = 0;
  let inaccessibleStyleSheets = 0;
  let deadline = performance.now() + 40;

  const visitRules = async (
    rules: CSSRuleList,
    inspectViewportRules = true,
    inspectPageBreakRules = true
  ): Promise<void> => {
    for (const rule of Array.from(rules)) {
      throwIfCanceled(signal);
      throwIfPreparationTimedOut(startedAt);
      if (rule instanceof CSSMediaRule) {
        if (!matchMedia(rule.conditionText).matches) continue;
        await visitRules(rule.cssRules, inspectViewportRules, inspectPageBreakRules);
        continue;
      }
      if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue;
      if (rule instanceof CSSStyleRule) {
        const hasViewportCandidate = inspectViewportRules && VIEWPORT_LAYOUT_PROPERTIES.some((property) => {
          const value = rule.style.getPropertyValue(property);
          return value.includes("var(") || hasViewportUnitToken(value) ||
            (freezeRootPercentages && /^(?:min-|max-)?(?:height|block-size)$/.test(property) && value.includes("%"));
        });
        const hasPageBreakCandidate = inspectPageBreakRules && FORCED_PAGE_BREAK_PROPERTIES.some((property) =>
          FORCED_PAGE_BREAK_VALUES.has(rule.style.getPropertyValue(property).trim().toLowerCase())
        );
        if (!hasViewportCandidate && !hasPageBreakCandidate) continue;
        let matches: NodeListOf<Element>;
        try {
          matches = document.querySelectorAll(rule.selectorText);
        } catch {
          continue;
        }
        for (const element of Array.from(matches)) {
          if (hasViewportCandidate) frozen += freezeDeclaration(state, element, rule.style, freezeRootPercentages);
          if (hasPageBreakCandidate) {
            forcedPageBreaksNeutralized += neutralizeForcedPageBreaks(state, element, rule.style);
          }
        }
      } else if ("cssRules" in rule) {
        try {
          await visitRules((rule as CSSGroupingRule).cssRules, inspectViewportRules, inspectPageBreakRules);
        } catch {
          // Some browser-managed rule groups cannot be inspected from an isolated world.
        }
      }
      if (performance.now() >= deadline) {
        await yieldToBrowser(signal);
        deadline = performance.now() + 40;
      }
    }
  };

  for (const sheet of Array.from(document.styleSheets)) {
    throwIfPreparationTimedOut(startedAt);
    try {
      await visitRules(sheet.cssRules);
    } catch {
      inaccessibleStyleSheets += 1;
    }
  }

  for (const element of Array.from(document.querySelectorAll<HTMLElement>("[style]"))) {
    throwIfPreparationTimedOut(startedAt);
    frozen += freezeDeclaration(state, element, element.style, freezeRootPercentages);
    forcedPageBreaksNeutralized += neutralizeForcedPageBreaks(state, element, element.style);
    if (performance.now() >= deadline) {
      await yieldToBrowser(signal);
      deadline = performance.now() + 40;
    }
  }

  return { frozen, forcedPageBreaksNeutralized, inaccessibleStyleSheets };
}

function containsAnswerId(element: Element, answerId: string): boolean {
  const exactIdPattern = new RegExp(`(?:^|[^0-9])${answerId}(?:[^0-9]|$)`);
  const candidates = [
    element,
    ...Array.from(
      element.querySelectorAll(
        '[data-zop], [data-za-extra-module], [data-id], [data-answer-id], [itemid], [id], [name], a[href*="/answer/"]'
      )
    )
  ];
  return candidates.some((candidate) =>
    Array.from(candidate.attributes).some((attribute) => exactIdPattern.test(attribute.value))
  );
}

function hideOutsideSelection(state: PagePreparationState, preserved: Element[]): number {
  let hidden = 0;
  const visit = (element: Element): void => {
    const insidePreserved = preserved.some((kept) => kept === element || kept.contains(element));
    if (insidePreserved) return;
    const containsPreserved = preserved.some((kept) => element.contains(kept));
    if (!containsPreserved) {
      if (element instanceof HTMLElement) {
        applyTemporaryStyle(state, element, "display", "none");
        hidden += 1;
      }
      return;
    }
    for (const child of Array.from(element.children)) visit(child);
  };
  for (const child of Array.from(document.body.children)) visit(child);
  return hidden;
}

function hideFixedInterface(state: PagePreparationState, root: ParentNode, preserved: Element[]): number {
  let hidden = 0;
  for (const element of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
    const position = getComputedStyle(element).position;
    if (position !== "fixed" && position !== "sticky") continue;
    if (preserved.some((kept) => element === kept || element.contains(kept))) continue;
    applyTemporaryStyle(state, element, "display", "none");
    hidden += 1;
  }
  return hidden;
}

function findZhihuQuestionSection(answer: Element): Element {
  const candidates = Array.from(document.querySelectorAll(".QuestionHeader")).filter(
    (section) => !section.contains(answer) && Boolean(section.querySelector(".QuestionHeader-title, h1"))
  );
  if (candidates.length !== 1) {
    throw userError(candidates.length === 0 ? "errorZhihuQuestionMissing" : "errorZhihuQuestionMultiple");
  }
  return candidates[0]!;
}

function createCapturePlan(state: PagePreparationState): CapturePlan {
  const answerId = extractZhihuAnswerId(location.href);
  if (!answerId) {
    const mode = defaultCaptureMode(location.href);
    return {
      mode,
      label: mode === "loaded-snapshot" ? t("captureLoadedSnapshot") : t("captureFullPage"),
      resourceRoots: [document],
      scrollTarget: null,
      hiddenBranches: 0
    };
  }

  const answerItems = Array.from(document.querySelectorAll(".AnswerItem"));
  const matches = answerItems.filter((item) => containsAnswerId(item, answerId));
  if (matches.length !== 1) {
    throw userError(matches.length === 0 ? "errorZhihuAnswerMissing" : "errorZhihuAnswerMultiple");
  }

  const answer = matches[0]!;
  if (answer.querySelector(".RichContent--collapsed")) {
    throw userError("errorZhihuAnswerCollapsed");
  }
  const questionSection = findZhihuQuestionSection(answer);

  let hiddenBranches = hideOutsideSelection(state, [questionSection, answer]);
  hiddenBranches += hideFixedInterface(state, document.body, [questionSection, answer]);
  return {
    mode: "zhihu-answer",
    label: t("captureZhihuQuestionAnswer"),
    resourceRoots: [questionSection, answer],
    scrollTarget: answer,
    hiddenBranches
  };
}

function imagesInRoots(roots: ParentNode[]): HTMLImageElement[] {
  return Array.from(new Set(roots.flatMap((root) => Array.from(root.querySelectorAll<HTMLImageElement>("img")))));
}

function eagerLoadImages(state: PagePreparationState, roots: ParentNode[]): void {
  for (const image of imagesInRoots(roots)) {
    applyTemporaryAttribute(state, image, "loading", "eager");
  }
}

async function preScroll(
  signal: AbortSignal,
  plan: CapturePlan,
  startedAt: number,
  recorder: FeedRecorder | null
): Promise<ScrollResult> {
  throwIfCanceled(signal);
  const initial = pageMetrics();
  const growthBudget = Math.max(
    window.innerHeight * MAX_CAPTURE_GROWTH_VIEWPORTS,
    initial.height * MAX_CAPTURE_GROWTH_RATIO
  );
  const genericBoundary = Math.min(MAX_PAGE_HEIGHT_PX, initial.height + growthBudget);
  let observedGrowth = 0;
  let lastHeight = initial.height;
  let idleSteps = 0;
  const startPosition = plan.scrollTarget ? Math.max(0, plan.scrollTarget.getBoundingClientRect().top + window.scrollY) : 0;
  let position = startPosition;

  window.scrollTo({ top: position, left: 0, behavior: "instant" });
  await sleep(80, signal);

  if (plan.mode === "loaded-snapshot") {
    return { stopReason: "loaded-boundary", observedGrowth: 0, scrollSteps: 0 };
  }
  recorder?.sample();

  // Pages that grow while scrolling, or that drop items they already showed,
  // are feeds: they get an explicit range and stop as soon as scrolling stops
  // adding content with text or media. What was captured is then exported
  // instead of failing on a limit.
  const isFeed = () => observedGrowth > 0 || (recorder?.isVirtualizing() ?? false);

  for (let iteration = 0; iteration < MAX_SCROLL_ITERATIONS; iteration += 1) {
    throwIfCanceled(signal);
    const elapsed = performance.now() - startedAt;
    if (isFeed() && (elapsed >= FEED_SCROLL_TIME_BUDGET_MS ||
        position - startPosition >= window.innerHeight * FEED_MAX_CAPTURE_VIEWPORTS)) {
      return { stopReason: "capture-limit", observedGrowth, scrollSteps: iteration };
    }
    if (elapsed >= PREPARATION_TIMEOUT_MS) {
      return { stopReason: "time-limit", observedGrowth, scrollSteps: iteration };
    }
    const metrics = pageMetrics();
    if (metrics.height > MAX_PAGE_HEIGHT_PX) return { stopReason: "height-limit", observedGrowth, scrollSteps: iteration };

    const targetBottom = plan.scrollTarget ? elementDocumentBottom(plan.scrollTarget) : Math.min(metrics.height, genericBoundary);
    position = Math.min(position + Math.max(480, window.innerHeight * 0.85), targetBottom);
    window.scrollTo({ top: position, left: 0, behavior: "instant" });
    await sleep(80, signal);

    const nextHeight = pageMetrics().height;
    if (nextHeight > lastHeight + LAYOUT_STABILITY_TOLERANCE_PX) observedGrowth += 1;
    lastHeight = nextHeight;
    if (recorder) {
      idleSteps = recorder.sample() > 0 ? 0 : idleSteps + 1;
      if (idleSteps >= FEED_IDLE_SCROLL_STEPS && isFeed()) {
        return { stopReason: "no-new-content", observedGrowth, scrollSteps: iteration + 1 };
      }
    }

    const updatedBottom = plan.scrollTarget ? elementDocumentBottom(plan.scrollTarget) : Math.min(nextHeight, genericBoundary);
    if (position + window.innerHeight >= updatedBottom - LAYOUT_STABILITY_TOLERANCE_PX) {
      await sleep(180, signal);
      recorder?.sample();
      const settledBottom = plan.scrollTarget
        ? elementDocumentBottom(plan.scrollTarget)
        : Math.min(pageMetrics().height, genericBoundary);
      if (position + window.innerHeight >= settledBottom - LAYOUT_STABILITY_TOLERANCE_PX) {
        const stopReason = plan.scrollTarget
          ? "target-bottom"
          : pageMetrics().height > genericBoundary
            ? "loaded-boundary"
            : "target-bottom";
        return { stopReason, observedGrowth, scrollSteps: iteration + 1 };
      }
    }
  }
  return { stopReason: isFeed() ? "capture-limit" : "scroll-limit", observedGrowth, scrollSteps: MAX_SCROLL_ITERATIONS };
}

async function waitForResources(roots: ParentNode[], signal: AbortSignal, timeoutMs: number): Promise<boolean> {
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

async function waitForStableLayout(signal: AbortSignal, timeoutMs: number): Promise<StabilityResult> {
  const startedAt = performance.now();
  let previous = pageMetrics();
  let stableSamples = 0;
  while (performance.now() - startedAt < timeoutMs) {
    await sleep(LAYOUT_STABILITY_SAMPLE_MS, signal);
    const current = pageMetrics();
    const stable =
      Math.abs(current.width - previous.width) <= LAYOUT_STABILITY_TOLERANCE_PX &&
      Math.abs(current.height - previous.height) <= LAYOUT_STABILITY_TOLERANCE_PX;
    stableSamples = stable ? stableSamples + 1 : 0;
    if (stableSamples >= LAYOUT_STABLE_SAMPLE_COUNT) {
      return { stable: true, stableSamples, metrics: current };
    }
    previous = current;
  }
  return { stable: false, stableSamples, metrics: pageMetrics() };
}

export async function preparePage(signal: AbortSignal, decorations?: ExportDecorations): Promise<PrepareResult> {
  if (hasPageState()) await cleanupPage();

  const startedAt = performance.now();
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const initial = pageMetrics();
  const styleElement = document.createElement("style");
  styleElement.dataset.swpPreparation = "true";
  styleElement.textContent = `
    html, body {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    *, *::before, *::after {
      animation-play-state: paused !important;
      transition-property: none !important;
      caret-color: transparent !important;
    }
  `;
  (document.head ?? document.documentElement).append(styleElement);
  const state: PagePreparationState = {
    scrollX,
    scrollY,
    styleElement,
    styleChanges: [],
    attributeChanges: [], nodes: [], fonts: []
  };
  setPageState(state);

  try {
    const plan = createCapturePlan(state);
    eagerLoadImages(state, plan.resourceRoots);
    const recorder = plan.mode === "full-page" ? new FeedRecorder() : null;
    const scroll = await preScroll(signal, plan, startedAt, recorder);
    throwIfPreparationTimedOut(startedAt);
    const feed = recorder?.statistics();
    const feedAssembly = recorder?.assemble(
      (element) => applyTemporaryStyle(state, element, "display", "none"),
      (element) => {
        applyTemporaryStyle(state, element, "min-height", "0px");
        applyTemporaryStyle(state, element, "height", "auto");
      }
    );
    if (feedAssembly) state.nodes.push(...feedAssembly.replacements);
    const resourceTimeout = Math.min(RESOURCE_WAIT_TIMEOUT_MS, remainingPreparationTime(startedAt));
    const resourceWaitTimedOut = await waitForResources(plan.resourceRoots, signal, resourceTimeout);
    throwIfPreparationTimedOut(startedAt);
    const hasDecorations = !!decorations && (decorations.header !== "none" || decorations.footer !== "none");
    const freeze = await freezeViewportDependentSizing(state, signal, startedAt, hasDecorations);
    await addDecorations(state, decorations, signal);
    const horizontalOverflowClipped = clipPrintOnlyHorizontalOverflow(state);
    window.scrollTo({ top: scrollY, left: scrollX, behavior: "instant" });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    throwIfPreparationTimedOut(startedAt);
    const stabilityTimeout = Math.min(LAYOUT_STABILITY_TIMEOUT_MS, remainingPreparationTime(startedAt));
    const stability = await waitForStableLayout(signal, stabilityTimeout);

    if (!stability.stable) {
      throw userError("errorPageChanging");
    }
    if (scroll.stopReason === "height-limit") {
      throw userError("errorPageSizeLimit");
    }
    if (scroll.stopReason === "time-limit" || scroll.stopReason === "scroll-limit") {
      throw userError("errorPreparationLimit");
    }

    const prepared = pageMetrics();
    const partialCapture = scroll.stopReason === "loaded-boundary" || scroll.stopReason === "no-new-content" ||
      scroll.stopReason === "capture-limit" || (feedAssembly?.replacements.length ?? 0) > 0;
    const captureMode: CaptureMode = plan.mode === "full-page" && partialCapture ? "loaded-snapshot" : plan.mode;
    // The export ends where painted content ends. Ordinary trailing space is
    // kept; a blank tail longer than a viewport (an estimated feed height, a
    // spacer, a stretched wrapper) is not part of the captured range.
    const contentBottom = Math.min(prepared.height, Math.ceil(paintedContentBottom()));
    const trailingBlank = Math.max(0, prepared.height - contentBottom);
    const exportHeight = contentBottom > 0 && trailingBlank > window.innerHeight
      ? Math.min(prepared.height, contentBottom + TRAILING_BLANK_KEPT_PX)
      : prepared.height;
    const diagnostics: PreparationDiagnostics = {
      captureMode,
      stopReason: scroll.stopReason,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      initial,
      prepared,
      stableSamples: stability.stableSamples,
      observedGrowth: scroll.observedGrowth,
      viewportRulesFrozen: freeze.frozen,
      forcedPageBreaksNeutralized: freeze.forcedPageBreaksNeutralized,
      inaccessibleStyleSheets: freeze.inaccessibleStyleSheets,
      hiddenBranches: plan.hiddenBranches,
      resourceWaitTimedOut,
      horizontalOverflowClipped,
      scrollSteps: scroll.scrollSteps,
      contentBottom,
      exportHeight,
      feed: feed && feed.virtualizedContainers > 0 ? { ...feed, assembledItems: feedAssembly?.capturedItems ?? 0 } : undefined
    };
    console.info("Save Web as PDF preparation", diagnostics);
    snapshotViewportSizes();

    return {
      width: prepared.width,
      height: prepared.height,
      exportHeight,
      title: document.title,
      url: location.href,
      captureMode,
      captureLabel: captureMode === plan.mode ? plan.label : t("captureLoadedSnapshot"),
      diagnostics
    };
  } catch (error) {
    await cleanupPage();
    throw error;
  }
}

// Viewport-sized boxes that stylesheets cannot reveal (cross-origin sheets,
// script-set sizes) still follow the viewport, and printing uses the paper as
// the viewport. Preparation records the screen lengths; when a print comes out
// longer than the page, the background lays the page out with a taller
// viewport and every length that moved is pinned to its screen value.
const VIEWPORT_SIZED_PROPERTIES = [
  "height", "padding-top", "padding-bottom", "margin-top", "margin-bottom",
  // Horizontal lengths too: one that grows with the paper height widens the
  // printed layout, and Chrome then scales the whole page down.
  "width", "left", "right", "padding-left", "padding-right", "margin-left", "margin-right"
] as const;
let viewportSizeSnapshot: WeakMap<Element, string[]> | null = null;

function elementsForViewportSizes(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("body, body *")).filter((element) => element instanceof HTMLElement);
}

function snapshotViewportSizes(): void {
  const snapshot = new WeakMap<Element, string[]>();
  for (const element of elementsForViewportSizes()) {
    const style = getComputedStyle(element);
    snapshot.set(element, VIEWPORT_SIZED_PROPERTIES.map((property) => style.getPropertyValue(property)));
  }
  viewportSizeSnapshot = snapshot;
}

export function freezeViewportSizes(): number {
  const state = peekPageState();
  const snapshot = viewportSizeSnapshot;
  viewportSizeSnapshot = null;
  if (!state || !snapshot) return 0;
  const changes: Array<[HTMLElement, string, string]> = [];
  for (const element of elementsForViewportSizes()) {
    const before = snapshot.get(element);
    if (!before) continue;
    const style = getComputedStyle(element);
    VIEWPORT_SIZED_PROPERTIES.forEach((property, index) => {
      const value = before[index]!;
      if (!/^-?(?:\d*\.)?\d+px$/.test(value) || style.getPropertyValue(property) === value) return;
      changes.push([element, property, value]);
      if (property === "height") changes.push([element, "min-height", value], [element, "max-height", value]);
    });
  }
  // Measure everything first, then write, so pinning one box cannot hide another.
  for (const [element, property, value] of changes) applyTemporaryStyle(state, element, property, value);
  return changes.length;
}

// Content that the screen clips horizontally can still widen the printed
// layout in some Chrome versions, which then shrinks the whole page. When a
// print comes out shrunk, the background asks for these steps in turn and
// keeps the first one that prints at full scale:
//   1: paint containment on every box that clips horizontal overflow;
//   2: also remove from layout what lies entirely right of such a box (it is
//      never visible on screen and, in a left-to-right row, moves nothing).
interface OverflowChange { element: HTMLElement; property: string; value: string; priority: string }
let overflowChanges: OverflowChange[] = [];

function clippingBoxes(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("body *")).filter((element) => {
    if (!(element instanceof HTMLElement) || element.scrollWidth <= element.clientWidth + 1) return false;
    const overflow = getComputedStyle(element).overflowX;
    return overflow !== "visible";
  });
}

export function describeHorizontalOverflow(): string[] {
  const width = document.documentElement.clientWidth;
  const label = (element: Element) => `${element.tagName.toLowerCase()}.${String(element.className).trim().split(/\s+/).slice(0, 2).join(".")}`;
  const reaching = Array.from(document.querySelectorAll("body *"))
    .map((element) => ({ element, right: element.getBoundingClientRect().right }))
    .filter(({ right }) => right > width + 1)
    .sort((a, b) => b.right - a.right);
  const groups = new Map<string, { count: number; right: number }>();
  for (const { element, right } of reaching) {
    let clip: Element | null = element.parentElement;
    while (clip && clip !== document.body && getComputedStyle(clip).overflowX === "visible") clip = clip.parentElement;
    const fixed = getComputedStyle(element).position === "fixed";
    const key = `${label(element)} in ${clip && clip !== document.body ? label(clip) : "page"}${fixed ? " (fixed)" : ""}`;
    const group = groups.get(key) ?? { count: 0, right: right };
    group.count += 1;
    groups.set(key, group);
  }
  return Array.from(groups, ([key, group]) => `${key}: ${group.count}, right ${Math.round(group.right)}`).slice(0, 12);
}

export function neutralizeHorizontalOverflow(step: 1 | 2): number {
  const state = peekPageState();
  if (!state) return 0;
  const apply = (element: HTMLElement, property: string, value: string) => {
    overflowChanges.push({
      element, property,
      value: element.style.getPropertyValue(property),
      priority: element.style.getPropertyPriority(property)
    });
    applyTemporaryStyle(state, element, property, value);
  };
  const boxes = clippingBoxes();
  const before = overflowChanges.length;
  for (const box of boxes) {
    if (step === 1) {
      apply(box, "contain", "paint");
      continue;
    }
    const right = box.getBoundingClientRect().right;
    const visit = (element: Element) => {
      for (const child of Array.from(element.children)) {
        if (!(child instanceof HTMLElement)) continue;
        const rect = child.getBoundingClientRect();
        if (rect.width > 0 && rect.left >= right - 0.5) apply(child, "display", "none");
        else if (rect.right > right + 0.5) visit(child);
      }
    };
    visit(box);
  }
  return overflowChanges.length - before;
}

export function undoHorizontalOverflow(): void {
  for (const change of overflowChanges.reverse()) {
    if (change.value) change.element.style.setProperty(change.property, change.value, change.priority);
    else change.element.style.removeProperty(change.property);
  }
  overflowChanges = [];
}

export async function cleanupPage(): Promise<void> {
  viewportSizeSnapshot = null;
  overflowChanges = [];
  const state = takePageState();
  if (!state) return;
  for (const node of state.nodes) node.remove();
  for (const font of state.fonts) document.fonts.delete(font);

  for (const change of [...state.styleChanges].reverse()) {
    const currentValue = change.element.style.getPropertyValue(change.property);
    const currentPriority = change.element.style.getPropertyPriority(change.property);
    if (currentValue !== change.appliedValue || currentPriority !== change.appliedPriority) continue;
    if (change.originalValue) {
      change.element.style.setProperty(change.property, change.originalValue, change.originalPriority);
    } else {
      change.element.style.removeProperty(change.property);
    }
  }
  for (const change of [...state.attributeChanges].reverse()) {
    if (change.element.getAttribute(change.name) !== change.appliedValue) continue;
    if (change.originalValue === null) change.element.removeAttribute(change.name);
    else change.element.setAttribute(change.name, change.originalValue);
  }
  state.styleElement.remove();
  window.scrollTo({ top: state.scrollY, left: state.scrollX, behavior: "instant" });
  // Opening preview backgrounds the source tab, where animation frames may
  // pause indefinitely. Restoration is already applied; don't stall editor or
  // session cleanup on the next paint. Cancel the deferred callback on timeout.
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => { cancelAnimationFrame(frame); resolve(); }, 100);
    const frame = requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
  });
}
