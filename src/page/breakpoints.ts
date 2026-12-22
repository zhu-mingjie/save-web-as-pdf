// The window's scroll bar counts when the page chooses its layout by the width
// of the window. Paper has none, so between the two widths the page would print
// in the layout of a narrower window.
import { pageRoots } from "./page-roots";
import { innerRules } from "./viewport-units";

const LENGTH = /(\d*\.?\d+)(px|r?em)/g;
// In a media query, em and rem stand for the browser's own font size.
const FONT_SIZE_PX = 16;

// Whether the page has a breakpoint that the window meets only with its scroll
// bar, or no longer meets with it.
export function hasBreakpointAtScrollBar(): boolean {
  const narrow = document.documentElement.clientWidth;
  const wide = window.innerWidth;
  if (wide <= narrow) return false;
  const isBetween = (media: string) => media.includes("width") && Array.from(media.matchAll(LENGTH)).some(([, value, unit]) => {
    const width = Number(value) * (unit === "px" ? 1 : FONT_SIZE_PX);
    // A window can be a fraction of a pixel wider than it says.
    return width > narrow && width < wide + 1;
  });
  const seen = new Set<CSSStyleSheet>();
  const inRules = (rules: CSSRuleList): boolean => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule && isBetween(rule.conditionText)) return true;
      if (rule instanceof CSSImportRule && (isBetween(rule.media.mediaText) || inSheet(rule.styleSheet))) return true;
      const inner = innerRules(rule);
      if (inner?.length && inRules(inner)) return true;
    }
    return false;
  };
  const inSheet = (sheet: CSSStyleSheet | null): boolean => {
    if (!sheet || seen.has(sheet)) return false;
    seen.add(sheet);
    if (isBetween(sheet.media.mediaText)) return true;
    try {
      return inRules(sheet.cssRules);
    } catch {
      // A sheet from another origin cannot be read.
      return false;
    }
  };
  return pageRoots().some((root) => [...root.styleSheets, ...root.adoptedStyleSheets].some(inSheet)) ||
    Array.from(document.querySelectorAll("source[media]")).some((source) => isBetween(source.getAttribute("media")!));
}
