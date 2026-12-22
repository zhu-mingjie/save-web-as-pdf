// What scrolls the page's content: the window, or a pane inside a page that
// itself stays still (chat, mail and document apps).
import { pageMetrics } from "../shared/page-metrics";
import { pageRoots } from "./page-roots";
import type { PagePreparationState } from "./page-state";
import { applyTemporaryStyle } from "./preparation-support";

export interface Scroller {
  extent(): number;
  view(): number;
  to(top: number): void;
  // Position of a viewport-relative coordinate inside the scrolled content.
  locate(viewportTop: number): number;
}

export const pageScroller: Scroller = {
  extent: () => pageMetrics().height,
  view: () => window.innerHeight,
  to: (top) => window.scrollTo({ top, left: 0, behavior: "instant" }),
  locate: (viewportTop) => viewportTop + window.scrollY
};

export const paneScroller = (pane: HTMLElement): Scroller => ({
  extent: () => pane.scrollHeight,
  view: () => pane.clientHeight,
  to: (top) => pane.scrollTo({ top, left: 0, behavior: "instant" }),
  locate: (viewportTop) => viewportTop - pane.getBoundingClientRect().top + pane.scrollTop
});

const MIN_HIDDEN_PX = 64;
const MIN_VIEWPORT_SHARE = 0.3;

const parentOf = (element: Element): Element | null =>
  element.assignedSlot ?? element.parentElement ?? (element.getRootNode() as ShadowRoot).host ?? null;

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
  let best: HTMLElement | null = null;
  let bestArea = viewport.width * viewport.height * MIN_VIEWPORT_SHARE;
  for (const root of pageRoots()) {
    for (const element of root.querySelectorAll<HTMLElement>("*")) {
      if (element.clientHeight < viewport.height / 2 || element === windowPane || element === document.documentElement) continue;
      if (element.scrollHeight - element.clientHeight <= Math.max(MIN_HIDDEN_PX, pageHidden * 2)) continue;
      if (!(element instanceof HTMLElement) || element instanceof HTMLTextAreaElement) continue;
      const rect = element.getBoundingClientRect();
      const width = Math.min(rect.right, viewport.width) - Math.max(rect.left, 0);
      const height = Math.min(rect.bottom, viewport.height) - Math.max(rect.top, 0);
      if (width <= 0 || height <= 0 || width * height < bestArea) continue;
      const style = getComputedStyle(element);
      if (!/^(?:auto|scroll|overlay)$/.test(style.overflowY) || style.visibility === "hidden") continue;
      best = element;
      bestArea = width * height;
    }
  }
  return best;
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
