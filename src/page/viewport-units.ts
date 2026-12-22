// Viewport-dependent sizing. Printing uses the paper as the viewport, so
// lengths in viewport units would grow to the paper size. Stylesheet rules
// are frozen to their screen values during preparation; lengths that no
// readable rule explains are recorded and, when a print shows they moved,
// pinned back to their screen values.
import { hasViewportUnitToken } from "../shared/capture-rules";
import { peekPageState } from "./page-state";
import type { PagePreparationState } from "./page-state";
import { pageRoots, type PageRoot } from "./page-roots";
import { applyTemporaryStyle, throwIfCanceled, throwIfPreparationTimedOut, yieldToBrowser } from "./preparation-support";

export const VIEWPORT_LAYOUT_PROPERTIES = [
  "height",
  "min-height",
  "max-height",
  "block-size",
  "min-block-size",
  "max-block-size",
  "flex-basis",
  "padding-top",
  "padding-bottom",
  "padding-block-start",
  "padding-block-end",
  "margin-top",
  "margin-bottom",
  "margin-block-start",
  "margin-block-end",
  "row-gap",
  "top",
  "bottom",
  "inset-block-start",
  "inset-block-end",
  // Widths from viewport-height units grow with the paper height when printed;
  // Chrome then lays the whole page out wider and scales it down.
  "width",
  "min-width",
  "max-width",
  "inline-size",
  "min-inline-size",
  "max-inline-size",
  "left",
  "right",
  "inset-inline-start",
  "inset-inline-end",
  "margin-left",
  "margin-right",
  "padding-left",
  "padding-right",
  "column-gap",
  // Text, tracks and offsets sized from the viewport height grow with the paper
  // as well: a 6vh heading prints at the height of a banner.
  "font-size",
  "line-height",
  "letter-spacing",
  "text-indent",
  "grid-template-rows",
  "grid-template-columns",
  "grid-auto-rows",
  "grid-auto-columns",
  "transform",
  "translate",
  "border-top-width",
  "border-bottom-width",
  "background-size",
  "background-position-y"
] as const;

export interface FreezeResult {
  frozen: number;
  forcedPageBreaksNeutralized: number;
  inaccessibleStyleSheets: number;
}

// Computed values are absolute lengths, track lists or matrices; keywords such
// as "auto" or "normal" have nothing to freeze.
const FREEZABLE_VALUE = /^(?:matrix(?:3d)?\(.+\)|(?:-?(?:\d*\.)?\d+px(?:,?\s+|$))+)$/i;

const FORCED_PAGE_BREAK_PROPERTIES = [
  "break-before",
  "break-after",
  "page-break-before",
  "page-break-after"
] as const;
const FORCED_PAGE_BREAK_VALUES = new Set(["always", "page", "left", "right", "recto", "verso"]);

function valueReferencesViewportUnit(
  value: string, element: Element, seen = new Set<string>(), includePercentages = false
): boolean {
  if (hasViewportUnitToken(value) || (includePercentages && value.includes("%"))) return true;
  const variablePattern = /var\(\s*(--[\w-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = variablePattern.exec(value))) {
    const variable = match[1]!;
    if (seen.has(variable)) continue;
    seen.add(variable);
    const resolved = getComputedStyle(element).getPropertyValue(variable);
    if (resolved && valueReferencesViewportUnit(resolved, element, seen, includePercentages)) return true;
  }
  return false;
}

function freezeDeclaration(
  state: PagePreparationState,
  element: Element,
  declaration: CSSStyleDeclaration,
  freezeRootPercentages = false
): number {
  if (!(element instanceof HTMLElement)) return 0;
  const computed = getComputedStyle(element);
  let frozen = 0;
  for (const property of VIEWPORT_LAYOUT_PROPERTIES) {
    const declared = declaration.getPropertyValue(property);
    // Wikipedia uses html/body height:100%. Once metadata becomes their sibling,
    // that height must not be resolved again against each PDF sheet's height.
    const includePercentages = freezeRootPercentages &&
      (element === document.documentElement || element === document.body) &&
      /^(?:min-|max-)?(?:height|block-size)$/.test(property);
    if (!declared || !valueReferencesViewportUnit(declared, element, new Set(), includePercentages)) continue;
    const resolved = computed.getPropertyValue(property).trim();
    if (!FREEZABLE_VALUE.test(resolved)) continue;
    applyTemporaryStyle(state, element, property, resolved);
    frozen += 1;
  }
  return frozen;
}

// A nested rule's selector is relative to its parent rule.
function nestedSelector(selector: string, parent: string): string {
  if (!parent) return selector;
  return selector.includes("&") ? selector.replace(/&/g, `:is(${parent})`) : `:is(${parent}) ${selector}`;
}

function neutralizeForcedPageBreaks(
  state: PagePreparationState,
  element: Element,
  declaration: CSSStyleDeclaration
): number {
  if (!(element instanceof HTMLElement)) return 0;
  let neutralized = 0;
  for (const property of FORCED_PAGE_BREAK_PROPERTIES) {
    const value = declaration.getPropertyValue(property).trim().toLowerCase();
    if (!FORCED_PAGE_BREAK_VALUES.has(value)) continue;
    applyTemporaryStyle(state, element, property, "auto");
    neutralized += 1;
  }
  return neutralized;
}

export async function freezeViewportDependentSizing(
  state: PagePreparationState,
  signal: AbortSignal,
  startedAt: number,
  freezeRootPercentages: boolean
): Promise<FreezeResult> {
  let frozen = 0;
  let forcedPageBreaksNeutralized = 0;
  let inaccessibleStyleSheets = 0;
  let deadline = performance.now() + 40;

  const visitRules = async (rules: CSSRuleList, root: PageRoot, parentSelector = ""): Promise<void> => {
    for (const rule of Array.from(rules)) {
      throwIfCanceled(signal);
      throwIfPreparationTimedOut(startedAt);
      if (rule instanceof CSSMediaRule) {
        if (!matchMedia(rule.conditionText).matches) continue;
        await visitRules(rule.cssRules, root, parentSelector);
        continue;
      }
      if (rule instanceof CSSImportRule) {
        if (rule.styleSheet && (!rule.media.mediaText || matchMedia(rule.media.mediaText).matches)) await visitSheet(rule.styleSheet, root);
        continue;
      }
      if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue;
      if (rule instanceof CSSStyleRule) {
        const selector = nestedSelector(rule.selectorText, parentSelector);
        if (rule.cssRules?.length) await visitRules(rule.cssRules, root, selector);
        const hasViewportCandidate = VIEWPORT_LAYOUT_PROPERTIES.some((property) => {
          const value = rule.style.getPropertyValue(property);
          return value.includes("var(") || hasViewportUnitToken(value) ||
            (freezeRootPercentages && /^(?:min-|max-)?(?:height|block-size)$/.test(property) && value.includes("%"));
        });
        const hasPageBreakCandidate = FORCED_PAGE_BREAK_PROPERTIES.some((property) =>
          FORCED_PAGE_BREAK_VALUES.has(rule.style.getPropertyValue(property).trim().toLowerCase())
        );
        if (!hasViewportCandidate && !hasPageBreakCandidate) continue;
        let matches: Element[];
        try {
          matches = Array.from(root.querySelectorAll(selector));
        } catch {
          continue;
        }
        if (root instanceof ShadowRoot && /:host\b/.test(selector)) matches.push(root.host);
        for (const element of matches) {
          if (hasViewportCandidate) frozen += freezeDeclaration(state, element, rule.style, freezeRootPercentages);
          if (hasPageBreakCandidate) {
            forcedPageBreaksNeutralized += neutralizeForcedPageBreaks(state, element, rule.style);
          }
        }
      } else if ("cssRules" in rule) {
        try {
          await visitRules((rule as CSSGroupingRule).cssRules, root, parentSelector);
        } catch {
          // Some browser-managed rule groups cannot be inspected from an isolated world.
        }
      }
      if (performance.now() >= deadline) {
        await yieldToBrowser(signal);
        deadline = performance.now() + 40;
      }
    }
  };

  const visitSheet = async (sheet: CSSStyleSheet, root: PageRoot): Promise<void> => {
    throwIfPreparationTimedOut(startedAt);
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      inaccessibleStyleSheets += 1;
      return;
    }
    await visitRules(rules, root);
  };

  const roots = pageRoots();
  for (const root of roots) {
    for (const sheet of [...Array.from(root.styleSheets), ...root.adoptedStyleSheets]) await visitSheet(sheet, root);
  }

  for (const element of roots.flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>("[style]")))) {
    throwIfPreparationTimedOut(startedAt);
    frozen += freezeDeclaration(state, element, element.style, freezeRootPercentages);
    forcedPageBreaksNeutralized += neutralizeForcedPageBreaks(state, element, element.style);
    if (performance.now() >= deadline) {
      await yieldToBrowser(signal);
      deadline = performance.now() + 40;
    }
  }

  return { frozen, forcedPageBreaksNeutralized, inaccessibleStyleSheets };
}

// Viewport-sized boxes that stylesheets cannot reveal (cross-origin sheets,
// script-set sizes) still follow the viewport, and printing uses the paper as
// the viewport. Preparation records the screen lengths; when a print comes out
// longer than the page, the background lays the page out with a taller
// viewport and every length that moved is pinned to its screen value.
const VIEWPORT_SIZED_PROPERTIES = [
  "height", "padding-top", "padding-bottom", "margin-top", "margin-bottom",
  // Horizontal lengths too: one that grows with the paper height widens the
  // printed layout, and Chrome then scales the whole page down.
  "width", "left", "right", "padding-left", "padding-right", "margin-left", "margin-right",
  "font-size", "line-height", "transform", "translate", "grid-template-rows"
] as const;
let viewportSizeSnapshot: WeakMap<Element, string[]> | null = null;

export function forgetViewportSizes(): void {
  viewportSizeSnapshot = null;
}

function elementsForViewportSizes(): HTMLElement[] {
  return pageRoots()
    .flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>(root instanceof Document ? "body, body *" : "*")))
    .filter((element) => element instanceof HTMLElement);
}

export function snapshotViewportSizes(): void {
  const snapshot = new WeakMap<Element, string[]>();
  for (const element of elementsForViewportSizes()) {
    const style = getComputedStyle(element);
    snapshot.set(element, VIEWPORT_SIZED_PROPERTIES.map((property) => style.getPropertyValue(property)));
  }
  viewportSizeSnapshot = snapshot;
}

export function freezeViewportSizes(): number {
  const state = peekPageState();
  const snapshot = viewportSizeSnapshot;
  viewportSizeSnapshot = null;
  if (!state || !snapshot) return 0;
  const changes: Array<[HTMLElement, string, string]> = [];
  for (const element of elementsForViewportSizes()) {
    const before = snapshot.get(element);
    if (!before) continue;
    const style = getComputedStyle(element);
    VIEWPORT_SIZED_PROPERTIES.forEach((property, index) => {
      const value = before[index]!;
      if (!FREEZABLE_VALUE.test(value) || style.getPropertyValue(property) === value) return;
      changes.push([element, property, value]);
      if (property === "height") changes.push([element, "min-height", value], [element, "max-height", value]);
    });
  }
  // Measure everything first, then write, so pinning one box cannot hide another.
  for (const [element, property, value] of changes) applyTemporaryStyle(state, element, property, value);
  return changes.length;
}
