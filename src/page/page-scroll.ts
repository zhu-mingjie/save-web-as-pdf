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
  PAGE_SCROLL_TIME_BUDGET_MS
} from "../shared/constants";
import { pageMetrics } from "../shared/page-metrics";
import type { PreparationStopReason } from "../shared/types";
import type { CapturePlan } from "./capture-plan";
import type { FeedRecorder } from "./feed-capture";
import { settleAnimations, type RevealRecorder } from "./reveal";
import { elementDocumentBottom, nextFrame, sleep, throwIfCanceled } from "./preparation-support";

const QUIET_STEPS = 4;

export interface ScrollResult {
  stopReason: PreparationStopReason;
  observedGrowth: number;
  scrollSteps: number;
}

export async function preScroll(
  signal: AbortSignal,
  plan: CapturePlan,
  startedAt: number,
  recorder: FeedRecorder | null,
  reveals: RevealRecorder | null = null
): Promise<ScrollResult> {
  throwIfCanceled(signal);
  const initial = pageMetrics();
  // Set once new items are appended at the end: only a bounded part of what
  // follows is captured. Images loading in place do not make a page a feed.
  let boundary = MAX_PAGE_HEIGHT_PX;
  let appending = false;
  let feedStart: { position: number; at: number } | null = null;
  let quietSteps = 0;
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

  // Pages that append items while scrolling, or that drop items they already
  // showed, are feeds: they get an explicit range and stop as soon as scrolling
  // stops adding content with text or media.
  const isFeed = () => appending || (recorder?.isVirtualizing() ?? false);

  for (let iteration = 0; iteration < MAX_SCROLL_ITERATIONS; iteration += 1) {
    throwIfCanceled(signal);
    const now = performance.now();
    // The feed's range is measured from where it begins, which can be below a
    // long article.
    if (isFeed()) feedStart ??= appending ? { position, at: now } : { position: startPosition, at: startedAt };
    if (now - startedAt >= PAGE_SCROLL_TIME_BUDGET_MS || (feedStart && (now - feedStart.at >= FEED_SCROLL_TIME_BUDGET_MS ||
        position - feedStart.position >= window.innerHeight * FEED_MAX_CAPTURE_VIEWPORTS))) {
      return { stopReason: "capture-limit", observedGrowth, scrollSteps: iteration };
    }
    const metrics = pageMetrics();
    if (metrics.height > MAX_PAGE_HEIGHT_PX) return { stopReason: "height-limit", observedGrowth, scrollSteps: iteration };

    const targetBottom = plan.scrollTarget ? elementDocumentBottom(plan.scrollTarget) : Math.min(metrics.height, boundary);
    position = Math.min(position + Math.max(480, window.innerHeight * 0.85), targetBottom);
    window.scrollTo({ top: position, left: 0, behavior: "instant" });
    // One frame is enough to trigger lazy loading; wait longer only while the
    // page reacts to scrolling.
    if (quietSteps < QUIET_STEPS) await sleep(80, signal);
    else await nextFrame(signal);

    const nextHeight = pageMetrics().height;
    const grew = nextHeight > lastHeight + LAYOUT_STABILITY_TOLERANCE_PX;
    if (grew) observedGrowth += 1;
    settleAnimations();
    const changing = reveals?.sample() ?? false;
    quietSteps = recorder && !grew && !changing && !recorder.takeActivity() ? quietSteps + 1 : 0;
    if (grew && !appending && recorder?.appendedBelow(lastHeight - 3 * window.innerHeight)) {
      appending = true;
      boundary = Math.min(MAX_PAGE_HEIGHT_PX, lastHeight + Math.max(
        window.innerHeight * MAX_CAPTURE_GROWTH_VIEWPORTS, lastHeight * MAX_CAPTURE_GROWTH_RATIO));
    }
    lastHeight = nextHeight;
    if (recorder) {
      idleSteps = recorder.sample() > 0 ? 0 : idleSteps + 1;
      if (idleSteps >= FEED_IDLE_SCROLL_STEPS && isFeed()) {
        return { stopReason: "no-new-content", observedGrowth, scrollSteps: iteration + 1 };
      }
    }

    const updatedBottom = plan.scrollTarget ? elementDocumentBottom(plan.scrollTarget) : Math.min(nextHeight, boundary);
    if (position + window.innerHeight >= updatedBottom - LAYOUT_STABILITY_TOLERANCE_PX) {
      await sleep(180, signal);
      recorder?.sample();
      const settledBottom = plan.scrollTarget
        ? elementDocumentBottom(plan.scrollTarget)
        : Math.min(pageMetrics().height, boundary);
      if (position + window.innerHeight >= settledBottom - LAYOUT_STABILITY_TOLERANCE_PX) {
        const stopReason = plan.scrollTarget
          ? "target-bottom"
          : pageMetrics().height > boundary
            ? "loaded-boundary"
            : "target-bottom";
        return { stopReason, observedGrowth, scrollSteps: iteration + 1 };
      }
    }
  }
  return { stopReason: "capture-limit", observedGrowth, scrollSteps: MAX_SCROLL_ITERATIONS };
}
