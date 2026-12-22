// Content that appears only once it is scrolled into view.
//
// Entrance animations are played to their end instead of being frozen at their
// first, usually invisible, frame. Elements that a page shows while they are in
// the viewport and hides again afterwards keep the look they had when visible.
import { pageRoots } from "./page-roots";
import type { PagePreparationState } from "./page-state";
import { applyTemporaryAttribute, sleep } from "./preparation-support";

const SHOWN_PROPERTIES = ["opacity", "visibility", "transform", "translate", "scale", "rotate", "filter", "clip-path"] as const;
const MIN_SIZE_PX = 24;
const SETTLE_LIMIT_MS = 1_500;

type Look = Record<(typeof SHOWN_PROPERTIES)[number], string>;

function readLook(element: Element): Look {
  const style = getComputedStyle(element);
  return Object.fromEntries(SHOWN_PROPERTIES.map((property) => [property, style.getPropertyValue(property)])) as Look;
}
const strength = (look: Look) => (look.visibility === "visible" ? Number(look.opacity) : 0);

let pausedAnimations: Animation[] = [];

// Finishes finite animations and pauses endless ones. Scroll-driven animations
// follow the scroll position and are handled like other revealed elements.
export function settleAnimations(): void {
  for (const animation of pageRoots().flatMap((root) => root.getAnimations())) {
    if (animation.playState !== "running" || !(animation.timeline instanceof DocumentTimeline)) continue;
    const end = animation.effect?.getComputedTiming().endTime;
    try {
      if (typeof end === "number" && Number.isFinite(end)) animation.finish();
      else { animation.pause(); pausedAnimations.push(animation); }
    } catch {
      // Animations without a usable timing are left alone.
    }
  }
}

export function resumeAnimations(): void {
  for (const animation of pausedAnimations) if (animation.playState === "paused") animation.play();
  pausedAnimations = [];
}

export class RevealRecorder {
  // Elements invisible at first, with the strongest look they have had since.
  private readonly looks = new Map<HTMLElement, { first: number; best: Look; last: number }>();

  constructor() {
    for (const element of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
      if (!(element instanceof HTMLElement) || element.closest("[data-swp-extension-root]")) continue;
      const style = getComputedStyle(element);
      const hidden = Number(style.opacity) < 0.99 ||
        (style.visibility === "hidden" && getComputedStyle(element.parentElement!).visibility !== "hidden");
      if (!hidden || style.display === "none") continue;
      const look = readLook(element);
      this.looks.set(element, { first: strength(look), best: look, last: strength(look) });
    }
  }

  // Returns whether anything is still changing.
  sample(): boolean {
    let changing = false;
    for (const [element, entry] of this.looks) {
      // Scripted entrances may still run after their element left the viewport.
      if (element.getBoundingClientRect().top > window.innerHeight) continue;
      const look = readLook(element);
      const now = strength(look);
      if (Math.abs(now - entry.last) > 0.01) changing = true;
      if (now >= strength(entry.best)) entry.best = look;
      entry.last = now;
    }
    return changing;
  }

  async settle(signal: AbortSignal): Promise<void> {
    const until = performance.now() + SETTLE_LIMIT_MS;
    let calm = 0;
    while (calm < 2 && performance.now() < until) {
      await sleep(80, signal);
      settleAnimations();
      calm = this.sample() ? 0 : calm + 1;
    }
  }

  // Keeps every element that appeared the way it looked in view. Pages that
  // hide it again may do so only after a delay, so all of them are kept.
  apply(state: PagePreparationState): number {
    const rules: string[] = [];
    const shown = Array.from(this.looks).filter(([element, entry]) =>
      element.isConnected && strength(entry.best) > entry.first + 0.05 && this.belongsToFlow(element));
    const rects = new Map(shown.map(([element]) => [element, element.getBoundingClientRect()]));
    for (const [element, entry] of shown) {
      if (this.sharesItsPlace(element, rects)) continue;
      applyTemporaryAttribute(state, element, "data-swp-reveal", String(rules.length));
      rules.push(`[data-swp-reveal="${rules.length}"]{${SHOWN_PROPERTIES.map((property) => `${property}:${entry.best[property]}!important`).join(";")}}`);
    }
    // A style sheet also wins over scripts that keep writing inline styles.
    state.styleElement.append(rules.join("\n"));
    return rules.length;
  }

  // Bars and captions pinned to the viewport are shown for a part of the
  // scroll range only; they do not belong to one place of the document.
  private belongsToFlow(element: HTMLElement): boolean {
    const rect = element.getBoundingClientRect();
    if (rect.width < MIN_SIZE_PX || rect.height < MIN_SIZE_PX) return false;
    for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) {
      if (/^(?:fixed|sticky)$/.test(getComputedStyle(node).position)) return false;
    }
    return true;
  }

  // Slides stacked in one place are shown in turns; keep the page's choice.
  private sharesItsPlace(element: HTMLElement, rects: Map<HTMLElement, DOMRect>): boolean {
    const own = rects.get(element)!;
    return Array.from(element.parentElement?.children ?? []).some((sibling) => {
      if (sibling === element) return false;
      const rect = sibling.getBoundingClientRect();
      const width = Math.min(own.right, rect.right) - Math.max(own.left, rect.left);
      const height = Math.min(own.bottom, rect.bottom) - Math.max(own.top, rect.top);
      return width > 0 && height > 0 && width * height > 0.5 * Math.max(own.width * own.height, rect.width * rect.height);
    });
  }
}
