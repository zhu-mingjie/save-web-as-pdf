// Content that appears only once it is scrolled into view.
//
// Entrance animations are played to their end instead of being frozen at their
// first, usually invisible, frame. Elements that a page shows while they are in
// the viewport and hides again afterwards keep the look they had when visible.
import { pageRoots } from "./page-roots";
import type { PagePreparationState } from "./page-state";
import { applyTemporaryAttribute, sleep } from "./preparation-support";

// An animation that keeps being started again, such as the progress bar of a
// slide show that moves on when it ends, is paused after this many times.
const MAX_FINISHES = 3;
// Looking for animations takes at most this share of the time.
const MAX_SCAN_SHARE = 0.06;

export class AnimationSettler {
  private readonly roots = pageRoots();
  private readonly finishes = new WeakMap<Element, number>();
  private paused: Animation[] = [];
  private nextScan = 0;

  constructor() {
    for (const root of this.roots) root.addEventListener("animationstart", this.onStart, true);
    this.scan(true);
  }

  private readonly onStart = (event: Event): void => {
    const { target, pseudoElement } = event as AnimationEvent;
    if (target instanceof Element) this.settle(target.getAnimations({ subtree: pseudoElement !== "" }));
  };

  // Delayed animations and those started by scripts announce nothing when they
  // are created and have to be looked for.
  scan(always = false): void {
    const startedAt = performance.now();
    if (!always && startedAt < this.nextScan) return;
    for (const root of this.roots) this.settle(root.getAnimations());
    const now = performance.now();
    this.nextScan = now + (now - startedAt) / MAX_SCAN_SHARE;
  }

  // Finishes finite animations and pauses endless ones. Scroll-driven ones
  // follow the scroll position and are handled like other revealed elements.
  private settle(animations: Animation[]): void {
    const finished = new Set<Element>();
    for (const animation of animations) {
      if (animation.playState !== "running" || !(animation.timeline instanceof DocumentTimeline)) continue;
      const end = animation.effect?.getComputedTiming().endTime;
      const target = (animation.effect as KeyframeEffect | null)?.target;
      try {
        if (typeof end === "number" && Number.isFinite(end) && (!target || (this.finishes.get(target) ?? 0) < MAX_FINISHES)) {
          animation.finish();
          if (target) finished.add(target);
        } else {
          animation.pause();
          this.paused.push(animation);
        }
      } catch {
        // Animations without a usable timing are left alone.
      }
    }
    for (const target of finished) this.finishes.set(target, (this.finishes.get(target) ?? 0) + 1);
  }

  release(): void {
    for (const root of this.roots) root.removeEventListener("animationstart", this.onStart, true);
    for (const animation of this.paused) if (animation.playState === "paused") animation.play();
    this.paused = [];
  }
}

const SHOWN_PROPERTIES = ["opacity", "visibility", "transform", "translate", "scale", "rotate", "filter", "clip-path"] as const;
const MIN_SIZE_PX = 24;
const SETTLE_LIMIT_MS = 1_500;

type Look = Record<(typeof SHOWN_PROPERTIES)[number], string>;

function readLook(style: CSSStyleDeclaration): Look {
  return Object.fromEntries(SHOWN_PROPERTIES.map((property) => [property, style.getPropertyValue(property)])) as Look;
}
const strengthOf = (look: Pick<Look, "opacity" | "visibility">) => (look.visibility === "visible" ? Number(look.opacity) : 0);

interface RevealEntry {
  first: number;
  last: number;
  best: Look;
}

export class RevealRecorder {
  // Elements that are invisible or faint at first, with the strongest look they
  // have had since.
  private readonly entries = new Map<HTMLElement, RevealEntry>();

  constructor(private readonly animations: AnimationSettler) {
    for (const element of document.body.querySelectorAll<HTMLElement>("*")) {
      if (!(element instanceof HTMLElement)) continue;
      const style = getComputedStyle(element);
      if (Number(style.opacity) >= 0.99 && style.visibility !== "hidden") continue;
      if (style.display === "none" || element.closest("[data-swp-extension-root]")) continue;
      // Visibility is inherited; only the topmost hidden element counts.
      if (Number(style.opacity) >= 0.99 && getComputedStyle(element.parentElement!).visibility === "hidden") continue;
      const strength = strengthOf(style);
      this.entries.set(element, { first: strength, last: strength, best: readLook(style) });
    }
  }

  // Returns whether anything is still changing.
  sample(): boolean {
    this.animations.scan();
    let changing = false;
    for (const [element, entry] of this.entries) {
      // Scripted entrances may still run after their element left the viewport.
      if (element.getBoundingClientRect().top > window.innerHeight) continue;
      const style = getComputedStyle(element);
      const strength = strengthOf(style);
      if (Math.abs(strength - entry.last) > 0.01) changing = true;
      if (strength >= strengthOf(entry.best)) entry.best = readLook(style);
      entry.last = strength;
    }
    return changing;
  }

  async settle(signal: AbortSignal): Promise<void> {
    const until = performance.now() + SETTLE_LIMIT_MS;
    let calm = 0;
    while (calm < 2 && performance.now() < until) {
      await sleep(80, signal);
      this.animations.scan(true);
      calm = this.sample() ? 0 : calm + 1;
    }
  }

  // Keeps every element that appeared the way it looked in view. Pages that
  // hide it again may do so only after a delay, so all of them are kept.
  apply(state: PagePreparationState): number {
    const rules: string[] = [];
    const siblings = new Map<Element, Map<Element, DOMRect>>();
    const shown = Array.from(this.entries).filter(([element, entry]) =>
      element.isConnected && strengthOf(entry.best) > entry.first + 0.05 &&
      this.belongsToFlow(element) && !this.sharesItsPlace(element, siblings));
    for (const [element, entry] of shown) {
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
  private sharesItsPlace(element: HTMLElement, siblings: Map<Element, Map<Element, DOMRect>>): boolean {
    const parent = element.parentElement;
    if (!parent) return false;
    let boxes = siblings.get(parent);
    if (!boxes) siblings.set(parent, boxes = new Map(Array.from(parent.children, (child) => [child, child.getBoundingClientRect()])));
    const own = boxes.get(element)!;
    for (const [sibling, box] of boxes) {
      if (sibling === element) continue;
      const width = Math.min(own.right, box.right) - Math.max(own.left, box.left);
      const height = Math.min(own.bottom, box.bottom) - Math.max(own.top, box.top);
      if (width > 0 && height > 0 && width * height > 0.5 * Math.max(own.width * own.height, box.width * box.height)) return true;
    }
    return false;
  }
}
