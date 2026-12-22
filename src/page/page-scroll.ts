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
import type { PreparationStopReason } from "../shared/types";
import type { CapturePlan } from "./capture-plan";
import type { FeedRecorder } from "./feed-capture";
import type { RevealRecorder } from "./reveal";
import { pageScroller, type Scroller } from "./scroller";
import { elementDocumentBottom, nextFrame, sleep, throwIfCanceled } from "./preparation-support";

const QUIET_STEPS = 4;
const STEP_MS = 80;
const LATE_FRAME_MS = 1_000;

// Waits for what a scroll step sets in motion: one frame is enough to trigger
// lazy loading, more time is needed only while the page reacts to scrolling. A
// page learns that it was scrolled with its next frame, so without one a list
// would never draw the rows that are passed. Tabs that paint none at all are not
// waited for again.
function createStepWait(signal: AbortSignal): (quiet: boolean) => Promise<void> {
  let limit = LATE_FRAME_MS;
  return async (quiet) => {
    const [painted] = await Promise.all([nextFrame(signal, limit), quiet ? undefined : sleep(STEP_MS, signal)]);
    if (!painted) limit = STEP_MS;
  };
}

export interface ScrollResult {
  stopReason: PreparationStopReason;
  observedGrowth: number;
  scrollSteps: number;
}

// Follows a chat from its end upwards. Going to its start first would load older
// messages, and chats that keep only a part of them would drop the newest ones,
// which the reader sees.
export async function preScrollUp(
  signal: AbortSignal, startedAt: number, recorder: FeedRecorder, reveals: RevealRecorder, scroller: Scroller
): Promise<ScrollResult> {
  const initialHeight = scroller.extent();
  const boundary = initialHeight + Math.max(window.innerHeight * MAX_CAPTURE_GROWTH_VIEWPORTS, initialHeight * MAX_CAPTURE_GROWTH_RATIO);
  let observedGrowth = 0;
  let distance = 0;
  let quietSteps = 0;
  let height = initialHeight;
  const waitForStep = createStepWait(signal);
  recorder.sample();
  for (let scrollSteps = 0; scrollSteps < MAX_SCROLL_ITERATIONS; scrollSteps += 1) {
    const result = (stopReason: PreparationStopReason): ScrollResult => ({ stopReason, observedGrowth, scrollSteps });
    const elapsed = performance.now() - startedAt;
    if (elapsed >= PAGE_SCROLL_TIME_BUDGET_MS || (recorder.isVirtualizing() &&
        (elapsed >= FEED_SCROLL_TIME_BUDGET_MS || distance >= window.innerHeight * FEED_MAX_CAPTURE_VIEWPORTS))) return result("capture-limit");
    if (height > MAX_PAGE_HEIGHT_PX) return result("height-limit");
    const position = scroller.position();
    const atStart = position < 1;
    if (atStart && height > boundary) return result("loaded-boundary");
    const step = Math.min(position, scroller.view() * 0.85);
    scroller.to(position - step);
    distance += step;
    await waitForStep(quietSteps >= QUIET_STEPS && !atStart);
    if (atStart) await sleep(100, signal);
    const added = scroller.extent() - height;
    const grew = added > LAYOUT_STABILITY_TOLERANCE_PX;
    height += added;
    if (grew) observedGrowth += 1;
    // Most chats stay at the message they showed when older ones appear.
    if (grew && scroller.position() < 1) scroller.to(added);
    const changing = await reveals.observe(signal);
    quietSteps = !grew && !changing && !recorder.takeActivity() ? quietSteps + 1 : 0;
    recorder.sample();
    if (atStart && !grew && scroller.position() < 1) return result("target-bottom");
  }
  return { stopReason: "capture-limit", observedGrowth, scrollSteps: MAX_SCROLL_ITERATIONS };
}

export async function preScroll(
  signal: AbortSignal,
  plan: CapturePlan,
  startedAt: number,
  recorder: FeedRecorder | null,
  reveals: RevealRecorder | null = null,
  scroller: Scroller = pageScroller
): Promise<ScrollResult> {
  throwIfCanceled(signal);
  // Set once new items are appended at the end: only a bounded part of what
  // follows is captured. Images loading in place do not make a page a feed.
  let appendingBoundary = MAX_PAGE_HEIGHT_PX;
  let appending = false;
  // Lists that drop items also grow a little at every step while they learn the
  // real item heights. Unless they load further items they are captured whole,
  // within the feed range.
  let loadsMore = false;
  const isVirtualizing = () => recorder?.isVirtualizing() ?? false;
  const boundary = () => (loadsMore || !isVirtualizing() ? appendingBoundary : MAX_PAGE_HEIGHT_PX);
  let feedStart: { position: number; at: number } | null = null;
  let quietSteps = 0;
  let observedGrowth = 0;
  let lastHeight = scroller.extent();
  let idleSteps = 0;
  const startPosition = plan.scrollTarget ? Math.max(0, plan.scrollTarget.getBoundingClientRect().top + window.scrollY) : 0;
  let position = startPosition;
  const waitForStep = createStepWait(signal);

  scroller.to(position);
  await waitForStep(false);

  if (plan.mode === "loaded-snapshot") {
    return { stopReason: "loaded-boundary", observedGrowth: 0, scrollSteps: 0 };
  }
  recorder?.sample();

  // Pages that append items while scrolling, or that drop items they already
  // showed, are feeds: they get an explicit range and stop as soon as scrolling
  // stops adding content with text or media.
  const isFeed = () => appending || isVirtualizing();
  // When a list replaces its first items by further ones at the end, the page
  // goes back to keep the ones in view in their place.
  const movedBack = () => isVirtualizing() && scroller.position() < position - LAYOUT_STABILITY_TOLERANCE_PX;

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
    const height = scroller.extent();
    if (height > MAX_PAGE_HEIGHT_PX) return { stopReason: "height-limit", observedGrowth, scrollSteps: iteration };
    if (movedBack()) position = scroller.position();

    const targetBottom = plan.scrollTarget ? elementDocumentBottom(plan.scrollTarget) : Math.min(height, boundary());
    // Never further than one view: lists that drop items may render no more than
    // what is in it.
    const step = scroller.view() * 0.85;
    const next = Math.min(position + step, targetBottom);
    scroller.to(next);
    // Scrolling stops where the page ends for now. What this step adds below
    // that end still has to be scrolled to.
    position = Math.min(next, Math.max(0, height - scroller.view()));
    await waitForStep(quietSteps >= QUIET_STEPS);

    const nextHeight = scroller.extent();
    const grew = nextHeight > lastHeight + LAYOUT_STABILITY_TOLERANCE_PX;
    if (grew) observedGrowth += 1;
    const changing = await reveals?.observe(signal) ?? false;
    quietSteps = recorder && !grew && !changing && !recorder.takeActivity() ? quietSteps + 1 : 0;
    if (grew && !appending && recorder?.appendedBelow(lastHeight - 3 * scroller.view())) {
      appending = true;
      appendingBoundary = Math.min(MAX_PAGE_HEIGHT_PX, lastHeight + Math.max(
        window.innerHeight * MAX_CAPTURE_GROWTH_VIEWPORTS, lastHeight * MAX_CAPTURE_GROWTH_RATIO));
    }
    // Measuring replaces the guessed heights of what this step brought into view;
    // more growth than that means further items.
    if (appending && nextHeight - lastHeight >= step + window.innerHeight) loadsMore = true;
    lastHeight = nextHeight;
    if (recorder) {
      idleSteps = recorder.sample() > 0 ? 0 : idleSteps + 1;
      if (idleSteps >= FEED_IDLE_SCROLL_STEPS && isFeed()) {
        return { stopReason: "no-new-content", observedGrowth, scrollSteps: iteration + 1 };
      }
    }

    const updatedBottom = plan.scrollTarget ? elementDocumentBottom(plan.scrollTarget) : Math.min(nextHeight, boundary());
    if (position + scroller.view() >= updatedBottom - LAYOUT_STABILITY_TOLERANCE_PX) {
      await sleep(180, signal);
      recorder?.sample();
      // Lists that keep only a part of their items go on without getting longer.
      if (movedBack()) continue;
      const settledBottom = plan.scrollTarget
        ? elementDocumentBottom(plan.scrollTarget)
        : Math.min(scroller.extent(), boundary());
      if (position + scroller.view() >= settledBottom - LAYOUT_STABILITY_TOLERANCE_PX) {
        const stopReason = plan.scrollTarget
          ? "target-bottom"
          : scroller.extent() > boundary()
            ? "loaded-boundary"
            : "target-bottom";
        return { stopReason, observedGrowth, scrollSteps: iteration + 1 };
      }
    }
  }
  return { stopReason: "capture-limit", observedGrowth, scrollSteps: MAX_SCROLL_ITERATIONS };
}
