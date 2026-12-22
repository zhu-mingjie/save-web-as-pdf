// Horizontal overflow that would make Chrome shrink the printed page.
import { pageMetrics } from "../shared/page-metrics";
import { peekPageState } from "./page-state";
import type { PagePreparationState } from "./page-state";
import { applyTemporaryStyle } from "./preparation-support";
import { viewportTakesBodyOverflow } from "./scroller";

// When anything in the printed layout reaches past the paper width (content
// that the screen layout clips or keeps narrower), Chrome lays the whole page
// out up to 1.5 times wider and scales it down, leaving the lower part of the
// sheet blank. A page that fits the viewport on screen, or hides what lies
// beside it, gets its horizontal overflow clipped at the root and body, which
// changes nothing on screen. Both are needed: overflow set on the body alone
// moves to the viewport.
export function clipPrintOnlyHorizontalOverflow(state: PagePreparationState): boolean {
  const { body, documentElement: root } = document;
  if (!body) return false;
  const fromBody = viewportTakesBodyOverflow();
  const hidden = /^(?:hidden|clip)$/.test(getComputedStyle(fromBody ? body : root).overflowX);
  if (pageMetrics().width > root.clientWidth + 2 && (!hidden || layoutIsWider(root.clientWidth))) return false;
  // With a value of its own on the root, the body's overflow stays on the body:
  // one that is as high as the window would cut off everything below.
  if (fromBody) applyTemporaryStyle(state, body, "overflow-y", "visible");
  applyTemporaryStyle(state, root, "overflow-x", "clip");
  applyTemporaryStyle(state, body, "overflow-x", "clip");
  if (pageMetrics().width > root.clientWidth + 2) hideBesidePage(state, root.clientWidth);
  return true;
}

// Whether the page's layout as a whole needs more width than the window has, as
// a desktop page does in half a window. Nothing of it may be cut off, even if
// the page does not let the window scroll sideways.
function layoutIsWider(width: number): boolean {
  const height = 0.75 * pageMetrics().height;
  const place = placeBeside(width);
  return Array.from(document.body.querySelectorAll("*")).some((element) =>
    element.getBoundingClientRect().height >= height && place(element) === "crossing" &&
    !/^(?:absolute|fixed)$/.test(getComputedStyle(element).position));
}

// Boxes positioned beside the page, such as a closed side menu, are not inside
// the body for clipping. They are out of reach on screen as well.
function hideBesidePage(state: PagePreparationState, width: number): void {
  const place = placeBeside(width);
  const boxes = Array.from(document.querySelectorAll<HTMLElement>("body *")).filter((element) =>
    element instanceof HTMLElement && place(element) === "beside" && getComputedStyle(element).position === "absolute" &&
    Array.from(element.querySelectorAll("*")).every((child) => /beside|empty/.test(place(child))));
  for (const element of boxes) applyTemporaryStyle(state, element, "display", "none");
}

// Where a box lies relative to the edge at which the page grows: the right one,
// or the left one in right-to-left pages.
function placeBeside(width: number): (element: Element) => "empty" | "beside" | "crossing" | "inside" {
  const rightToLeft = getComputedStyle(document.body).direction === "rtl";
  return (element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0) return "empty";
    const [start, end] = rightToLeft ? [width - rect.right, width - rect.left] : [rect.left, rect.right];
    return start >= width - 0.5 ? "beside" : end > width + 2 ? "crossing" : "inside";
  };
}

// Chrome also counts positioned content that a box clips horizontally (the
// slides of a carousel under overflow: hidden) when it decides whether the
// printed layout is wider than the paper, and then shrinks the whole page up
// to 1.5 times. When a print comes out shrunk, the background asks for these
// steps in turn and keeps the first one that prints at full scale:
//   1: take out of layout what lies entirely beyond the right edge of a box
//      that clips it (never visible on screen; in a left-to-right row nothing
//      before it moves), and what lies beside a page that clips;
//   2: also narrow what still crosses the page's right edge inside such a box
//      to the part inside the page (the cut-off card at a carousel edge).
interface OverflowChange { element: HTMLElement; property: string; value: string; priority: string }
let overflowChanges: OverflowChange[] = [];

export function forgetHorizontalOverflow(): void {
  overflowChanges = [];
}

function clippingBoxes(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("body *")).filter((element) => {
    if (!(element instanceof HTMLElement) || element.scrollWidth <= element.clientWidth + 1) return false;
    return getComputedStyle(element).overflowX !== "visible";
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

const REPLACED_ELEMENTS = new Set(["IMG", "VIDEO", "CANVAS", "SVG", "PICTURE", "IFRAME", "OBJECT", "EMBED"]);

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
  const before = overflowChanges.length;
  const pageWidth = document.documentElement.clientWidth;
  for (const box of clippingBoxes()) {
    const right = box.getBoundingClientRect().right;
    // Children that overflow without being wider (a flex row as wide as its
    // container) are entered too, to reach the items that stick out.
    const visit = (element: Element) => {
      for (const child of Array.from(element.children)) {
        if (!(child instanceof HTMLElement) || getComputedStyle(child).display === "none") continue;
        const rect = child.getBoundingClientRect();
        if (rect.width > 0 && rect.left >= right - 0.5) apply(child, "display", "none");
        else if (rect.right > right + 0.5 || child.scrollWidth > child.clientWidth + 1) visit(child);
      }
    };
    visit(box);
  }
  // The page can be such a box itself.
  if (getComputedStyle(document.documentElement).overflowX === "clip") {
    const place = placeBeside(pageWidth);
    const beside = new Set<Element>(Array.from(document.querySelectorAll("body *")).filter((element) => element instanceof HTMLElement && place(element) === "beside"));
    for (const element of beside) {
      let outer = element.parentElement;
      while (outer && !beside.has(outer)) outer = outer.parentElement;
      if (!outer) apply(element as HTMLElement, "display", "none");
    }
  }
  if (step === 2) {
    // Narrow the outermost boxes that still cross the page edge, then look
    // again for their children, a few levels deep.
    const insideClip = (element: Element) => {
      for (let ancestor = element.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
        if (getComputedStyle(ancestor).overflowX !== "visible") return true;
      }
      return false;
    };
    for (let pass = 0; pass < 8; pass += 1) {
      const crossing = Array.from(document.querySelectorAll<HTMLElement>("body *")).filter((element) => {
        if (!(element instanceof HTMLElement)) return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.left < pageWidth && rect.right > pageWidth + 0.5 && insideClip(element);
      });
      const outermost = crossing.filter((element) => !crossing.some((other) => other !== element && other.contains(element)));
      if (outermost.length === 0) break;
      for (const element of outermost) {
        const width = Math.max(0, Math.floor(pageWidth - element.getBoundingClientRect().left));
        // Keep the height, so text that wraps in the narrower box cannot make
        // the row taller.
        const height = getComputedStyle(element).height;
        if (/^\d*\.?\d+px$/.test(height)) {
          apply(element, "height", height);
          apply(element, "max-height", height);
        }
        apply(element, "overflow-x", "hidden");
        apply(element, "overflow-y", "hidden");
        apply(element, "max-width", `${width}px`);
        apply(element, "min-width", "0px");
        // Where only its edge is inside the page, the frame is wider than that.
        if (element.getBoundingClientRect().width > width + 0.5) {
          for (const property of ["padding-left", "padding-right", "border-left-width", "border-right-width"]) apply(element, property, "0px");
        }
        if (REPLACED_ELEMENTS.has(element.tagName.toUpperCase())) {
          apply(element, "object-fit", "cover");
          apply(element, "object-position", "left top");
        }
      }
    }
  }
  return overflowChanges.length - before;
}

export function undoHorizontalOverflow(): void {
  const recorded = peekPageState()?.styleChanges;
  for (const change of overflowChanges.reverse()) {
    if (change.value) change.element.style.setProperty(change.property, change.value, change.priority);
    else change.element.style.removeProperty(change.property);
    // A length that preparation had frozen before this step stays recorded, so
    // cleanup must look for the frozen value again.
    const entry = recorded?.find(change.element, change.property);
    if (entry) { entry.appliedValue = change.value; entry.appliedPriority = change.priority; }
  }
  overflowChanges = [];
}
