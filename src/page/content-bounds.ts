// Finds where the page's painted, in-flow content ends, in document
// coordinates. Fixed-position elements are left out: they belong to the
// viewport, not to the document's length. The result is the DOM-known end of
// the captured range; export compares it with the document height to decide
// how much of the document the PDF has to cover.
import { shadowRootOf } from "./page-roots";

const REPLACED_ELEMENTS = new Set([
  "IMG", "VIDEO", "CANVAS", "SVG", "IFRAME", "OBJECT", "EMBED", "INPUT", "TEXTAREA",
  "SELECT", "BUTTON", "HR", "AUDIO", "METER", "PROGRESS"
]);

function hasVisibleColor(value: string): boolean {
  if (!value || value === "transparent") return false;
  const alpha = value.match(/rgba?\([^)]*[,/]\s*([\d.]+%?)\s*\)/i)?.[1];
  if (alpha === undefined) return true;
  return Number.parseFloat(alpha) > 0;
}

function paintsOwnBox(element: Element, style: CSSStyleDeclaration): boolean {
  if (REPLACED_ELEMENTS.has(element.tagName.toUpperCase())) return true;
  if (element.tagName.includes("-")) return true;
  if (hasVisibleColor(style.backgroundColor) || style.backgroundImage !== "none") return true;
  if (style.boxShadow !== "none" || style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) return true;
  for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
    if (style[`border${side}Style`] !== "none" && Number.parseFloat(style[`border${side}Width`]) > 0 &&
        hasVisibleColor(style[`border${side}Color`])) return true;
  }
  return false;
}

function hasGeneratedContent(element: Element): boolean {
  for (const pseudo of ["::before", "::after"]) {
    const content = getComputedStyle(element, pseudo).content;
    if (content && content !== "none" && content !== "normal") return true;
  }
  return false;
}

function textBottom(node: Text): number {
  if (!node.data.trim()) return Number.NEGATIVE_INFINITY;
  const range = document.createRange();
  range.selectNodeContents(node);
  const rect = range.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? rect.bottom : Number.NEGATIVE_INFINITY;
}

export function paintedContentBottom(): number {
  if (!document.body) return 0;
  let bottom = Number.NEGATIVE_INFINITY;

  // clipBottom: viewport-relative bottom of the nearest clipping ancestor.
  const visit = (element: Element, clipBottom: number): void => {
    const style = getComputedStyle(element);
    if (style.display === "none" || style.position === "fixed" || style.contentVisibility === "hidden") return;
    if (Number.parseFloat(style.opacity) === 0) return;
    const rect = element.getBoundingClientRect();
    const visible = style.visibility !== "hidden" && style.visibility !== "collapse";
    const clipped = (value: number) => Math.min(value, clipBottom);

    // The root and body backgrounds paint the whole canvas, so their own boxes
    // say nothing about where content ends.
    const isRootBox = element === document.documentElement || element === document.body;
    if (!isRootBox && visible && rect.width > 0 && rect.height > 0 && clipped(rect.bottom) > bottom) {
      if (paintsOwnBox(element, style) || hasGeneratedContent(element)) bottom = clipped(rect.bottom);
    }
    const clipsChildren = !isRootBox &&
      (style.overflowY !== "visible" || /\b(paint|strict|content)\b/.test(style.contain));
    const childClip = clipsChildren ? Math.min(clipBottom, rect.bottom) : clipBottom;
    if (REPLACED_ELEMENTS.has(element.tagName.toUpperCase())) return;
    // Shadow content can be taller than its host, or the host may have no box.
    const shadow = shadowRootOf(element);
    for (const child of [...(shadow ? Array.from(shadow.childNodes) : []), ...Array.from(element.childNodes)]) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (visible) bottom = Math.max(bottom, Math.min(textBottom(child as Text), childClip));
      } else if (child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName.toUpperCase() !== "HEAD") {
        visit(child as Element, childClip);
      }
    }
  };

  visit(document.documentElement, Number.POSITIVE_INFINITY);
  return Number.isFinite(bottom) ? Math.max(0, bottom + window.scrollY) : 0;
}
