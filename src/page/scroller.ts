// What scrolls the page's content: the window, or a pane inside a page that
// itself stays still (chat, mail and document apps).
import { pageMetrics } from "../shared/page-metrics";
import { pageRoots, shadowRootOf } from "./page-roots";
import type { PagePreparationState } from "./page-state";
import { applyTemporaryStyle, hideTemporarily } from "./preparation-support";

export interface Scroller {
  extent(): number;
  view(): number;
  position(): number;
  to(top: number): void;
  // Position of a viewport-relative coordinate inside the scrolled content.
  locate(viewportTop: number): number;
}

export const pageScroller: Scroller = {
  extent: () => pageMetrics().height,
  view: () => window.innerHeight,
  position: () => window.scrollY,
  to: (top) => window.scrollTo({ top, left: 0, behavior: "instant" }),
  locate: (viewportTop) => viewportTop + window.scrollY
};

export function paneScroller(pane: HTMLElement): Scroller {
  // A pane that is laid out from its end counts its position from there.
  const { display, flexDirection } = getComputedStyle(pane);
  const reversed = display.endsWith("flex") && flexDirection === "column-reverse";
  const start = () => (reversed ? pane.clientHeight - pane.scrollHeight : 0);
  const position = () => pane.scrollTop - start();
  return {
    extent: () => pane.scrollHeight,
    view: () => pane.clientHeight,
    position,
    to: (top) => pane.scrollTo({ top: top + start(), left: 0, behavior: "instant" }),
    locate: (viewportTop) => viewportTop - pane.getBoundingClientRect().top + position()
  };
}

// Whether a pane stands at its end, as the ones of chats do.
export const standsAtEnd = (scroller: Scroller): boolean =>
  scroller.position() > 0 && scroller.position() + scroller.view() >= scroller.extent() - 2;

const MIN_HIDDEN_PX = 64;
const MIN_VIEWPORT_SHARE = 0.3;

const parentOf = (element: Element): Element | null =>
  element.assignedSlot ?? element.parentElement ?? (element.getRootNode() as ShadowRoot).host ?? null;

export function isInside(element: Element, outer: Element): boolean {
  let node = parentOf(element);
  while (node && node !== outer) node = parentOf(node);
  return node !== null;
}

// Overflow set on the body applies to the window unless the root sets its own.
export function viewportTakesBodyOverflow(): boolean {
  const { overflowX, overflowY } = getComputedStyle(document.documentElement);
  return overflowX === "visible" && overflowY === "visible";
}

// The pane that holds the page's main content, when the page scrolls there and
// not (or hardly) in the window. It can be the body itself.
export function findMainPane(): HTMLElement | null {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const windowPane = viewportTakesBodyOverflow() ? document.body : null;
  const pageHidden = Math.max(0, (document.scrollingElement ?? document.documentElement).scrollHeight - viewport.height);
  const minimumArea = viewport.width * viewport.height * MIN_VIEWPORT_SHARE;
  let best: { element: HTMLElement; area: number; hidden: number } | null = null;
  for (const root of pageRoots()) {
    for (const element of root.querySelectorAll<HTMLElement>("*")) {
      if (element.clientHeight < viewport.height / 2 || element === windowPane || element === document.documentElement) continue;
      const hidden = element.scrollHeight - element.clientHeight;
      if (hidden <= Math.max(MIN_HIDDEN_PX, pageHidden * 2)) continue;
      if (!(element instanceof HTMLElement) || element instanceof HTMLTextAreaElement) continue;
      const rect = element.getBoundingClientRect();
      const width = Math.min(rect.right, viewport.width) - Math.max(rect.left, 0);
      const height = Math.min(rect.bottom, viewport.height) - Math.max(rect.top, 0);
      const area = Math.max(0, width) * Math.max(0, height);
      if (area < minimumArea) continue;
      const style = getComputedStyle(element);
      if (!/^(?:auto|scroll|overlay)$/.test(style.overflowY) || style.visibility === "hidden") continue;
      // The largest one, but as with the window: a box inside a pane counts only
      // if it holds clearly more than the pane around it.
      if (best && (isInside(element, best.element) ? hidden <= best.hidden * 2 : area < best.area)) continue;
      best = { element, area, hidden };
    }
  }
  return best?.element ?? null;
}

// Lets the pane and everything around it grow to the full content, which turns
// the page into an ordinary long document. Returns whether that worked.
export function expandPane(state: PagePreparationState, pane: HTMLElement): boolean {
  const set = (element: HTMLElement, styles: Record<string, string>) => {
    for (const [property, value] of Object.entries(styles)) applyTemporaryStyle(state, element, property, value);
  };
  const content = pane.scrollHeight;
  const growth = content - pane.clientHeight;
  const chain: HTMLElement[] = [];
  for (let node: Element | null = pane; node; node = parentOf(node)) if (node instanceof HTMLElement) chain.push(node);
  // Measure everything before changing anything.
  const boxes = chain.map((element) => ({ element, style: { ...pick(getComputedStyle(element)) }, rect: element.getBoundingClientRect() }));
  for (const [element, styles] of heightsByShare(pane)) set(element, styles);
  for (const [index, { element, style, rect }] of boxes.entries()) {
    if (style.display === "contents") continue;
    const inner = boxes[index - 1];
    if (inner && style.display.endsWith("grid")) set(element, { "grid-template-rows": flexibleRow(style.gridTemplateRows, inner.rect.top - rect.top) });
    // Content that is positioned on its own, in the pane or around it, does not
    // stretch its box, and bars below would end up on top of it.
    const stretched = !inner || /^(?:absolute|fixed)$/.test(inner.style.position) ? growth : 0;
    const height = Number.parseFloat(style.height) || rect.height;
    set(element, {
      height: "auto", "max-height": "none", "min-height": `${element === document.documentElement ? 0 : Math.floor(height + stretched)}px`,
      "overflow-y": "visible", "overflow-x": element === pane || /^(?:hidden|clip)$/.test(style.overflowX) ? "clip" : "visible",
      contain: "none", "content-visibility": "visible"
    });
    // In a column, flexing would squeeze the content back into its old height;
    // in a row it only sets the width.
    const outer = boxes[index + 1]?.style;
    if (outer?.display.endsWith("flex") && outer.flexDirection.startsWith("column")) {
      set(element, { "flex-grow": "0", "flex-shrink": "0", "flex-basis": "auto" });
    }
    // Panes stretched between two offsets would keep their height; fixed ones
    // would not lengthen the document.
    if (style.position === "fixed") {
      set(element, { position: "absolute", top: `${rect.top + window.scrollY}px`, left: `${rect.left + window.scrollX}px`, width: `${rect.width}px`, right: "auto", bottom: "auto" });
    } else if (style.position === "absolute") {
      set(element, { width: `${rect.width}px`, bottom: "auto" });
    }
  }
  return pageMetrics().height >= content * 0.95;
}

// The present heights of everything in the pane that is as high as a share of
// it, such as sections of 100%. They would shrink to their content when the
// pane has no height of its own any more.
function heightsByShare(pane: HTMLElement): Array<[HTMLElement, Record<string, string>]> {
  const found = new Set<Element>([pane]);
  for (const element of found) {
    for (const child of element.children) found.add(child);
    for (const child of shadowRootOf(element)?.children ?? []) found.add(child);
    if (element instanceof HTMLSlotElement) for (const child of element.assignedElements()) found.add(child);
  }
  const heights: Array<[HTMLElement, Record<string, string>]> = [];
  for (const element of found) {
    if (!(element instanceof HTMLElement)) continue;
    const specified = element.computedStyleMap();
    const isShare = (property: string) => String(specified.get(property)).includes("%");
    const { display, height, gridTemplateRows } = getComputedStyle(element);
    const styles: Record<string, string> = {};
    if (display.endsWith("grid") && (isShare("grid-auto-rows") || isShare("grid-template-rows"))) styles["grid-template-rows"] = gridTemplateRows;
    if (element !== pane && height.endsWith("px")) {
      for (const property of ["height", "min-height", "max-height"]) if (isShare(property)) styles[property] = height;
      const outer = isShare("flex-basis") ? getComputedStyle(parentOf(element)!) : null;
      if (outer?.display.endsWith("flex") && outer.flexDirection.startsWith("column")) styles["flex-basis"] = height;
    }
    if (Object.keys(styles).length > 0) heights.push([element, styles]);
  }
  return heights;
}

// Lets the grid row that starts at the given offset grow with its content.
function flexibleRow(rows: string, offset: number): string {
  let top = 0;
  return rows.split(" ").map((row) => {
    const start = top;
    top += Number.parseFloat(row) || 0;
    return offset >= start - 1 && offset < top - 1 ? "auto" : row;
  }).join(" ");
}

function pick(style: CSSStyleDeclaration) {
  return {
    display: style.display, position: style.position, height: style.height, overflowX: style.overflowX,
    flexDirection: style.flexDirection, gridTemplateRows: style.gridTemplateRows
  };
}

// Bars that stick to the lower edge of the window cover the middle of what they
// belong to. For the export they go to their own place, the end of it. A box
// that covers nothing, such as a side column, stays where it is on screen.
export function releaseBottomBars(state: PagePreparationState): void {
  const isSticky = (element: Element) => getComputedStyle(element).position === "sticky";
  const bars = pageRoots().flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>("*"))).filter((element) =>
    element instanceof HTMLElement && isSticky(element) && getComputedStyle(element).bottom !== "auto" && sticksToWindow(element));
  const covering = bars.filter((bar) => {
    const box = bar.getBoundingClientRect();
    const around: ParentNode | null = getComputedStyle(bar).display.startsWith("table") ? bar.closest("table") : bar.parentNode;
    return Array.from(around?.querySelectorAll("*") ?? []).some((other) => {
      const { left, right, top, bottom } = other.getBoundingClientRect();
      return Math.min(right, box.right) - Math.max(left, box.left) > 2 && Math.min(bottom, box.bottom) - Math.max(top, box.top) > 2 &&
        !bar.contains(other) && !other.contains(bar) && !/^(?:sticky|absolute|fixed)$/.test(getComputedStyle(other).position);
    });
  });
  for (const bar of covering) applyTemporaryStyle(state, bar, "bottom", "auto");
}

// Hides what is fixed to the window but parked outside it, such as closed
// drawers and buttons that slide in later, and cuts off what a fixed bar keeps
// above the window, such as a closed menu or more of its background. Every sheet
// draws them again: below the window they would come out at the top of the next
// sheet, above it at the end of the one before.
export function hideParkedBoxes(state: PagePreparationState): void {
  const isOutside = ({ left, right, top, bottom }: DOMRect) =>
    right <= 0 || left >= window.innerWidth || bottom <= 0 || top >= window.innerHeight;
  const parked: HTMLElement[] = [];
  const standing: Array<[HTMLElement, number]> = [];
  for (const element of pageRoots().flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>("*")))) {
    if (!(element instanceof HTMLElement)) continue;
    const { position, clipPath, transform, scale, rotate } = getComputedStyle(element);
    if (position !== "fixed" || !hangsOnWindow(element)) continue;
    const boxes = [element, ...element.querySelectorAll("*")].map((part) => part.getBoundingClientRect()).filter(({ width, height }) => width > 0 && height > 0);
    if (boxes.length === 0) continue;
    if (boxes.every(isOutside)) parked.push(element);
    // Generated content reaches there as well, but has no box to be measured.
    else if (clipPath === "none" && scale === "none" && rotate === "none" && /^(?:none|matrix\(1, 0, 0, 1, .*)$/.test(transform)) {
      standing.push([element, element.getBoundingClientRect().top]);
    }
  }
  for (const box of parked) hideTemporarily(state, box);
  for (const [box, top] of standing) applyTemporaryStyle(state, box, "clip-path", `inset(${-top}px -100vmax -100vmax)`);
}

// Some boxes hold the fixed elements inside them, which then scroll along.
function hangsOnWindow(element: Element): boolean {
  for (let node = parentOf(element); node; node = parentOf(node)) {
    const { transform, translate, rotate, scale, perspective, filter, backdropFilter, contain, willChange, contentVisibility } = getComputedStyle(node);
    if ([transform, translate, rotate, scale, perspective, filter, backdropFilter].some((value) => value !== "none") || contentVisibility !== "visible" ||
        /paint|layout|strict|content/.test(contain) || /transform|translate|rotate|scale|perspective|filter/.test(willChange)) return false;
  }
  return true;
}

// Whether an element sticks to the window and not to a box that scrolls itself.
function sticksToWindow(element: Element): boolean {
  for (let node = parentOf(element); node && node !== document.body && node !== document.documentElement; node = parentOf(node)) {
    if (!/^(?:visible|clip)$/.test(getComputedStyle(node).overflowY)) return false;
  }
  return true;
}
