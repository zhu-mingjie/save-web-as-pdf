// Content that appears only once it is scrolled into view.
//
// Entrance animations are played to their end instead of being frozen at their
// first, usually invisible, frame. Elements that a page shows while they are in
// the viewport and hides again afterwards keep the look they had when visible.
import { pageRoots } from "./page-roots";
import type { PagePreparationState } from "./page-state";
import { applyTemporaryAttribute, applyTemporaryStyle, sleep } from "./preparation-support";

// An animation that keeps being started again, such as the progress bar of a
// slide show that moves on when it ends, is paused after this many times.
const MAX_FINISHES = 3;
// Looking for animations takes at most this share of the time.
const MAX_SCAN_SHARE = 0.06;

export class AnimationSettler {
  private readonly roots = pageRoots();
  private readonly finishes = new WeakMap<Element, number>();
  // Elements whose scripted animation was finished before its delay was over.
  // Libraries move the element with a script of their own, which still waits.
  readonly rushed = new WeakSet<Element>();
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
      const { endTime: end, delay } = animation.effect?.getComputedTiming() ?? {};
      const target = (animation.effect as KeyframeEffect | null)?.target;
      try {
        if (typeof end === "number" && Number.isFinite(end) && (!target || (this.finishes.get(target) ?? 0) < MAX_FINISHES)) {
          const scripted = !(animation instanceof CSSAnimation || animation instanceof CSSTransition);
          if (target && scripted && Number(animation.currentTime) < Number(delay)) this.rushed.add(target);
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
// A single line of small text counts, a tracking pixel does not.
const MIN_SIZE_PX = 8;
const SETTLE_LIMIT_MS = 1_500;
// Scrolling pauses while something moves into view, to see where it comes to
// rest: a few looks at each position, within this time for the whole page.
const LOOK_AGAIN_TIMES = 3;
const LOOK_AGAIN_MS = 50;
const LOOK_AGAIN_LIMIT_MS = 2_500;
const FULL_STRENGTH = 0.99;

type Look = Record<(typeof SHOWN_PROPERTIES)[number], string>;

function readLook(style: CSSStyleDeclaration): Look {
  return Object.fromEntries(SHOWN_PROPERTIES.map((property) => [property, style.getPropertyValue(property)])) as Look;
}
// How visible an element makes itself, from 0 to 1.
export const strengthOf = (look: Pick<Look, "opacity" | "visibility">) => (look.visibility === "visible" ? Number(look.opacity) : 0);

interface RevealEntry {
  // The look when the element was found, hidden or faint.
  initial: Look;
  // The strongest look since, and whether it had come to rest.
  best: Look;
  settled: boolean;
  // Whether the look follows the scroll position.
  linked: boolean;
  last: number;
}

// Waits until a page that was scrolled back has hidden again what it shows only
// further down. Some libraries take their time to fade it out.
export async function settleHidden(signal: AbortSignal): Promise<void> {
  const until = performance.now() + SETTLE_LIMIT_MS;
  for (let calm = 0, before = ""; calm < 2 && performance.now() < until;) {
    const now = Array.from(document.body.querySelectorAll("*"), (element) => getComputedStyle(element).opacity).join();
    calm = now === before ? calm + 1 : 0;
    before = now;
    await sleep(80, signal);
  }
}

const REVEALED_BY = 0.05;
const isRevealed = ({ initial }: RevealEntry, strength: number) => strength > strengthOf(initial) + REVEALED_BY;

// Transparency that is meant to stay is a plain number such as 0.6; a stage of
// a fade follows the scroll position or, driven by a script, has many decimals.
const isStageOfFade = ({ best, linked }: RevealEntry) =>
  strengthOf(best) < FULL_STRENGTH && (linked || best.opacity.length > "0.125".length);
const followsScroll = (element: Element) =>
  element.getAnimations().some(({ timeline }) => timeline !== null && !(timeline instanceof DocumentTimeline));

// How a revealed element is exported. One that was still moving or fading in
// when it was last seen is put where that ends: fully visible in its own place.
function finalLook(entry: RevealEntry, rushed: boolean): Look {
  const { initial, best } = entry;
  const arrived = entry.settled && !isStageOfFade(entry);
  const waiting = rushed && best.transform === initial.transform;
  if (arrived && !waiting) return best;
  const look = { ...best };
  if (!arrived) look.opacity = "1";
  for (const property of SHOWN_PROPERTIES) {
    if (property !== "opacity" && property !== "visibility" && (waiting || best[property] !== initial[property])) look[property] = "none";
  }
  return look;
}

export class RevealRecorder {
  // Elements that are invisible or faint at first, with the strongest look they
  // have had since.
  private readonly entries = new Map<HTMLElement, RevealEntry>();
  private added: Node[] = [];
  private spentLooking = 0;
  private readonly observer = new MutationObserver((records) => this.collect(records));

  constructor(private readonly animations: AnimationSettler) {
    this.watch(document.body);
    this.observer.observe(document.body, { childList: true, subtree: true });
  }

  private collect(records: MutationRecord[]): void {
    for (const record of records) for (const node of record.addedNodes) this.added.push(node);
  }

  private watch(root: Element): void {
    for (const element of [root, ...root.querySelectorAll("*")]) {
      if (!(element instanceof HTMLElement) || this.entries.has(element)) continue;
      const style = getComputedStyle(element);
      if (Number(style.opacity) >= FULL_STRENGTH && style.visibility !== "hidden") continue;
      if (style.display === "none" || element.closest("[data-swp-extension-root]")) continue;
      // Visibility is inherited; only the topmost hidden element counts.
      if (Number(style.opacity) >= FULL_STRENGTH && getComputedStyle(element.parentElement!).visibility === "hidden") continue;
      const look = readLook(style);
      this.entries.set(element, { initial: look, best: look, settled: false, linked: false, last: strengthOf(look) });
    }
  }

  // Follows what the last scroll step brought into view. Returns whether the
  // page reacted to it.
  async observe(signal: AbortSignal): Promise<boolean> {
    const reacted = this.sample(true);
    for (let look = 0, changing = reacted; changing && look < LOOK_AGAIN_TIMES && this.spentLooking < LOOK_AGAIN_LIMIT_MS; look += 1) {
      await sleep(LOOK_AGAIN_MS, signal);
      this.spentLooking += LOOK_AGAIN_MS;
      changing = this.sample();
    }
    return reacted;
  }

  // Returns whether anything is still changing.
  private sample(scrolled = false): boolean {
    this.animations.scan();
    this.collect(this.observer.takeRecords());
    for (const node of this.added) if (node instanceof Element && node.isConnected) this.watch(node);
    this.added = [];
    let changing = false;
    for (const [element, entry] of this.entries) {
      const { top, bottom } = element.getBoundingClientRect();
      if (top > window.innerHeight) continue;
      const style = getComputedStyle(element);
      const strength = strengthOf(style);
      const faded = Math.abs(strength - entry.last) > 0.01;
      entry.last = strength;
      if (faded) changing = true;
      if (!isRevealed(entry, strength)) continue;
      const look = readLook(style);
      const same = SHOWN_PROPERTIES.every((property) => look[property] === entry.best[property]);
      if (scrolled && entry.settled && (faded || !same) || strength < FULL_STRENGTH && followsScroll(element)) entry.linked = true;
      // Scripted entrances may still run after their element left the viewport,
      // but a look that follows the scroll position is right only within it.
      if (strength < strengthOf(entry.best) || (entry.linked && bottom <= 0)) continue;
      entry.settled = same;
      entry.best = look;
      if (!same) changing = true;
    }
    return changing;
  }

  // Waits until everything that scrolling set in motion has come to rest.
  async settle(signal: AbortSignal): Promise<void> {
    const until = performance.now() + SETTLE_LIMIT_MS;
    this.animations.scan(true);
    for (let calm = 0; performance.now() < until;) {
      calm = this.sample() ? 0 : calm + 1;
      if (calm === 2 || this.entries.size === 0) return;
      await sleep(80, signal);
    }
  }

  // Waits until what is in view after scrolling back has come to rest again.
  async settleViewport(signal: AbortSignal): Promise<void> {
    const until = performance.now() + SETTLE_LIMIT_MS;
    for (let calm = 0, before = ""; calm < 2 && performance.now() < until;) {
      this.animations.scan();
      const now = viewportLook();
      calm = now === before ? calm + 1 : 0;
      before = now;
      await sleep(80, signal);
    }
  }

  dispose(): void {
    this.observer.disconnect();
  }

  // Keeps every element that appeared the way it looked in view. Pages that
  // hide it again may do so only after a delay, so all of them are kept.
  apply(state: PagePreparationState): number {
    const shown = Array.from(this.entries).filter(([element, entry]) =>
      element.isConnected && isRevealed(entry, strengthOf(entry.best)) && belongsToFlow(element));
    const looks = shown.map(([element, entry]) => finalLook(entry, this.animations.rushed.has(element)));
    // A style sheet also wins over scripts that keep writing inline styles, but
    // not over an offset in viewport units that was frozen while it was hidden.
    const frozen = shown.flatMap(([element], index) => SHOWN_PROPERTIES.flatMap((property) => {
      const change = state.styleChanges.find(element, property);
      return change ? [{ element, property, value: change.appliedValue, look: looks[index]![property] }] : [];
    }));
    for (const { element, property, look } of frozen) applyTemporaryStyle(state, element, property, look);
    const rules = shown.map(([element], index) => {
      applyTemporaryAttribute(state, element, "data-swp-reveal", String(index));
      return `[data-swp-reveal="${index}"]{${SHOWN_PROPERTIES.map((property) => `${property}:${looks[index]![property]}!important`).join(";")}}`;
    });
    state.styleElement.append(rules.join("\n"));
    // Slides stacked in one place are shown in turns; keep the page's choice.
    const stacked = new Set(stackedElements(shown.map(([element]) => element)));
    for (const element of stacked) element.removeAttribute("data-swp-reveal");
    for (const { element, property, value } of frozen) if (stacked.has(element)) applyTemporaryStyle(state, element, property, value);
    return shown.length - stacked.size;
  }
}

// Where everything in view, or shortly below it, is and how opaque it is.
function viewportLook(): string {
  const looks: string[] = [];
  for (const element of document.body.querySelectorAll("*")) {
    const { left, top, bottom, width } = element.getBoundingClientRect();
    if (bottom > 0 && top < 2 * window.innerHeight && width > 0) looks.push(`${left},${top},${width},${bottom},${getComputedStyle(element).opacity}`);
  }
  return looks.join(";");
}

// Bars and captions pinned to the viewport are shown for a part of the scroll
// range only; they do not belong to one place of the document. Sizes are read
// without transforms: a card that flips in has no height while it is hidden.
function belongsToFlow(element: HTMLElement): boolean {
  if (element.offsetWidth < MIN_SIZE_PX || element.offsetHeight < MIN_SIZE_PX) return false;
  for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) {
    if (/^(?:fixed|sticky)$/.test(getComputedStyle(node).position)) return false;
  }
  return true;
}

// Those among the elements that mostly cover, or are covered by, a visible sibling.
function stackedElements(elements: HTMLElement[]): HTMLElement[] {
  const siblings = new Map<Element, Array<{ element: Element; box: DOMRect }>>();
  const visibleChildren = (parent: Element) => Array.from(parent.children)
    .filter((child) => strengthOf(getComputedStyle(child)) > 0.05)
    .map((child) => ({ element: child, box: child.getBoundingClientRect() }));
  return elements.filter((element) => {
    const parent = element.parentElement;
    if (!parent) return false;
    if (!siblings.has(parent)) siblings.set(parent, visibleChildren(parent));
    const own = element.getBoundingClientRect();
    return siblings.get(parent)!.some(({ element: sibling, box }) => {
      if (sibling === element) return false;
      const width = Math.min(own.right, box.right) - Math.max(own.left, box.left);
      const height = Math.min(own.bottom, box.bottom) - Math.max(own.top, box.top);
      return width > 0 && height > 0 && width * height > 0.5 * Math.max(own.width * own.height, box.width * box.height);
    });
  });
}
