import {
  FINISHING_TIME_MS,
  LAYOUT_STABILITY_TIMEOUT_MS,
  RESOURCE_WAIT_TIMEOUT_MS,
  SCROLL_REACTION_MS,
  TRAILING_BLANK_KEPT_PX
} from "../shared/constants";
import type { CaptureMode, PreparationDiagnostics, PrepareResult } from "../shared/types";
import type { PagePreparationState } from "./page-state";
import { ChangeList, hasPageState, setPageState, takePageState } from "./page-state";
import { documentColors } from "../shared/color-scheme";
import { keepDarkColors } from "./color-scheme";
import { addDecorations } from "./decorations";
import { userError } from "../shared/i18n";
import type { ExportDecorations } from "../shared/settings";
import { pageMetrics } from "../shared/page-metrics";
import { hasBreakpointAtScrollBar } from "./breakpoints";
import { measureContent } from "./content-bounds";
import { FeedRecorder } from "./feed-capture";
import { pageRoots } from "./page-roots";
import { createCapturePlan } from "./capture-plan";
import { holdLists } from "./late-items";
import { preScroll, preScrollUp } from "./page-scroll";
import { expandPane, findMainPane, hideParkedBoxes, pageScroller, paneScroller, releaseBottomBars, standsAtEnd } from "./scroller";
import { AnimationSettler, RevealRecorder, settleHidden } from "./reveal";
import { clipPrintOnlyHorizontalOverflow, forgetHorizontalOverflow } from "./horizontal-overflow";
import { forgetViewportSizes, freezeViewportDependentSizing, snapshotViewportSizes } from "./viewport-units";
import {
  applyTemporaryStyle,
  eagerLoadImages,
  HIDDEN_ATTRIBUTE,
  hideTemporarily,
  loadWaitingImages,
  nextFrame,
  remainingPreparationTime,
  sleep,
  throwIfPreparationTimedOut,
  waitForResources,
  waitForStableLayout
} from "./preparation-support";

export { freezeViewportSizes } from "./viewport-units";
export { describeHorizontalOverflow, neutralizeHorizontalOverflow, undoHorizontalOverflow } from "./horizontal-overflow";

export async function preparePage(signal: AbortSignal, decorations?: ExportDecorations): Promise<PrepareResult> {
  if (hasPageState()) await cleanupPage();

  const startedAt = performance.now();
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const scrolled = pageRoots().flatMap((root) => Array.from(root.querySelectorAll("*")))
    .filter((element) => element.scrollTop !== 0 || element.scrollLeft !== 0)
    .map((element) => ({ element, top: element.scrollTop, left: element.scrollLeft }));
  const styleElement = document.createElement("style");
  styleElement.dataset.swpPreparation = "true";
  // The sheet is made to fit the page, whatever paper the page itself asks for.
  styleElement.textContent = `
    @page { size: auto !important; margin: 0 !important; page-orientation: upright !important; }
    html, body {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    *, *::before, *::after {
      page: auto !important;
      transition-property: none !important;
      caret-color: transparent !important;
    }
    [${HIDDEN_ATTRIBUTE}] { display: none !important; }
    ${hasBreakpointAtScrollBar() ? "html { scrollbar-width: none !important; } html::-webkit-scrollbar, body::-webkit-scrollbar { display: none !important; }" : ""}
  `;
  (document.head ?? document.documentElement).append(styleElement);
  const initial = pageMetrics();
  const state: PagePreparationState = {
    scrollX,
    scrollY,
    scrolled,
    styleElement,
    styleChanges: new ChangeList(),
    attributeChanges: new ChangeList(), mediaChanges: [], nodes: [], fonts: []
  };
  setPageState(state);

  try {
    // Wherever the reader is, the page is captured the way it looks at its top.
    // Further down, bars that stick to the window, by their style or by a
    // script, would cover the middle of the PDF.
    pageScroller.to(0);
    const plan = createCapturePlan(state);
    eagerLoadImages(state, plan.resourceRoots);
    const pane = plan.mode === "full-page" ? findMainPane() : null;
    const scroller = pane ? paneScroller(pane) : pageScroller;
    const isChat = !!pane && standsAtEnd(scroller);
    const isScrolled = scrollX > 0 || scrollY > 0 || (pane?.scrollTop ?? 0) !== 0;
    if (pane) {
      state.pane = { element: pane, atEnd: isChat };
      scrolled.push({ element: pane, top: pane.scrollTop, left: pane.scrollLeft });
    }
    if (!isChat) scroller.to(0);
    const animations = new AnimationSettler();
    state.animations = animations;
    if (isScrolled) {
      await sleep(SCROLL_REACTION_MS, signal);
      animations.scan(true);
      if (plan.mode === "full-page") await settleHidden(signal);
    }
    const recorder = plan.mode === "full-page" ? new FeedRecorder(scroller) : null;
    const reveals = plan.mode === "full-page" ? new RevealRecorder(animations) : null;
    let scroll;
    try {
      scroll = isChat && recorder && reveals
        ? await preScrollUp(signal, startedAt, recorder, reveals, scroller)
        : await preScroll(signal, plan, startedAt, recorder, reveals, scroller);
      await reveals?.settle(signal);
    } finally {
      recorder?.dispose();
      reveals?.dispose();
    }
    if (scroll.stopReason === "height-limit") throw userError("errorPageSizeLimit");
    throwIfPreparationTimedOut(startedAt);
    // Lists draw their first items again before they are rebuilt, not after.
    pageScroller.to(0);
    scroller.to(0);
    await sleep(SCROLL_REACTION_MS, signal);
    const feed = recorder?.statistics();
    const feedAssembly = recorder?.assemble(
      (element, property, value) => applyTemporaryStyle(state, element, property, value),
      (element) => hideTemporarily(state, element)
    );
    if (feedAssembly) state.nodes.push(...feedAssembly.replacements);
    // An unfolded pane has both ends in view, where further items are loaded.
    // Other pages are held only if they do not settle.
    const hold = () => { state.heldLists ??= holdLists(state); };
    if (pane || scroll.stopReason === "loaded-boundary") hold();
    loadWaitingImages(state, plan.resourceRoots);
    const resourceTimeout = Math.min(RESOURCE_WAIT_TIMEOUT_MS, Math.max(0, remainingPreparationTime(startedAt) - FINISHING_TIME_MS));
    const resourceWaitTimedOut = await waitForResources(plan.resourceRoots, signal, resourceTimeout);
    throwIfPreparationTimedOut(startedAt);
    const hasDecorations = !!decorations && (decorations.header !== "none" || decorations.footer !== "none");
    const freeze = await freezeViewportDependentSizing(state, signal, startedAt, hasDecorations);
    const paneExpanded = pane ? expandPane(state, pane) : undefined;
    const horizontalOverflowClipped = clipPrintOnlyHorizontalOverflow(state);
    await addDecorations(state, decorations, signal);
    keepDarkColors(state);
    await nextFrame(signal);
    await nextFrame(signal);
    releaseBottomBars(state);
    hideParkedBoxes(state);
    animations.scan(true);
    const revealed = reveals?.apply(state) ?? 0;
    throwIfPreparationTimedOut(startedAt);
    const stabilityTimeout = Math.min(LAYOUT_STABILITY_TIMEOUT_MS, remainingPreparationTime(startedAt));
    const [stability] = await Promise.all([
      waitForStableLayout(signal, stabilityTimeout, hold),
      reveals?.settleViewport(signal)
    ]);

    if (!stability.stable) {
      throw userError("errorPageChanging");
    }

    const prepared = pageMetrics();
    const partialCapture = scroll.stopReason === "loaded-boundary" || scroll.stopReason === "no-new-content" ||
      scroll.stopReason === "capture-limit" || (feedAssembly?.replacements.length ?? 0) > 0;
    const captureMode: CaptureMode = plan.mode === "full-page" && partialCapture ? "loaded-snapshot" : plan.mode;
    // The export ends where painted content ends. Ordinary trailing space is
    // kept; a blank tail longer than a viewport (an estimated feed height, a
    // spacer, a stretched wrapper) is not part of the captured range.
    const { bottom, innerBottom, looseMargins } = measureContent(prepared);
    // On paper a floating box needs room for the margin below it, or it goes to
    // the next sheet as a whole. Below the end of the page a margin has no use.
    for (const [element, margin] of looseMargins) applyTemporaryStyle(state, element, "margin-bottom", `${margin}px`);
    const contentBottom = Math.min(prepared.height, Math.ceil(bottom));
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
      revealed,
      paneExpanded,
      scrollSteps: scroll.scrollSteps,
      contentBottom,
      innerBottom: Math.min(prepared.height, Math.ceil(innerBottom)),
      exportHeight,
      feed: feed && feed.virtualizedContainers > 0 ? { ...feed, assembledItems: feedAssembly?.capturedItems ?? 0 } : undefined
    };
    console.info("Save Web as PDF preparation", diagnostics);
    snapshotViewportSizes();
    const colors = documentColors();

    return {
      width: prepared.width,
      height: prepared.height,
      exportHeight,
      title: document.title,
      url: location.href,
      captureMode,
      prefersDark: colors.prefersDark,
      isDark: colors.isDark(document.documentElement),
      diagnostics
    };
  } catch (error) {
    await cleanupPage();
    throw error;
  }
}

export async function cleanupPage(): Promise<void> {
  forgetViewportSizes();
  forgetHorizontalOverflow();
  const state = takePageState();
  if (!state) return;
  state.heldLists?.disconnect();
  state.animations?.release();
  for (const node of state.nodes) node.remove();
  for (const font of state.fonts) document.fonts.delete(font);

  for (const change of state.styleChanges.latestFirst()) {
    const currentValue = change.element.style.getPropertyValue(change.property);
    const currentPriority = change.element.style.getPropertyPriority(change.property);
    if (currentValue !== change.appliedValue || currentPriority !== change.appliedPriority) continue;
    if (change.originalValue) {
      change.element.style.setProperty(change.property, change.originalValue, change.originalPriority);
    } else {
      change.element.style.removeProperty(change.property);
      // An empty attribute would match the page's [style] selectors.
      if (!change.hadStyle && change.element.getAttribute("style") === "") change.element.removeAttribute("style");
    }
  }
  for (const change of state.attributeChanges.latestFirst()) {
    if (change.element.getAttribute(change.name) !== change.appliedValue) continue;
    if (change.originalValue === null) change.element.removeAttribute(change.name);
    else change.element.setAttribute(change.name, change.originalValue);
  }
  for (const [media, original] of state.mediaChanges) media.mediaText = original;
  state.styleElement.remove();
  // Boxes around an unfolded pane were stretched and lost their position as well.
  for (const { element, top, left } of state.scrolled) {
    const toEnd = state.pane?.element === element && state.pane.atEnd && top > 0;
    element.scrollTo({ top: toEnd ? element.scrollHeight : top, left, behavior: "instant" });
  }
  window.scrollTo({ top: state.scrollY, left: state.scrollX, behavior: "instant" });
  // Opening preview backgrounds the source tab, where animation frames may
  // pause indefinitely. Restoration is already applied; don't stall editor or
  // session cleanup on the next paint. Cancel the deferred callback on timeout.
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => { cancelAnimationFrame(frame); resolve(); }, 100);
    const frame = requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
  });
}
