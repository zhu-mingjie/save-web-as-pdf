// Scrolling through the page before export, within an explicit range.
import {
  FEED_IDLE_SCROLL_STEPS,
  FEED_MAX_CAPTURE_VIEWPORTS,
  FEED_SCROLL_TIME_BUDGET_MS,
  LAYOUT_STABILITY_TOLERANCE_PX,
  MAX_CAPTURE_GROWTH_RATIO,
  MAX_CAPTURE_GROWTH_VIEWPORTS,
  MAX_PAGE_HEIGHT_PX,
  MAX_SCROLL_ITERATIONS,
  PREPARATION_TIMEOUT_MS
} from "../shared/constants";
import { pageMetrics } from "../shared/page-metrics";
import type { PreparationStopReason } from "../shared/types";
import type { CapturePlan } from "./capture-plan";
import type { FeedRecorder } from "./feed-capture";
import { elementDocumentBottom, sleep, throwIfCanceled } from "./preparation-support";

export interface ScrollResult {
  stopReason: PreparationStopReason;
  observedGrowth: number;
  scrollSteps: number;
}

export async function preScroll(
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
