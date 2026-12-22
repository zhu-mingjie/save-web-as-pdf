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

// Computed values worth freezing are matrices and lists that hold an absolute
// length, such as "900px" or "[main] 900px auto"; keywords alone are not.
const FREEZABLE_VALUE = /^(?:matrix(?:3d)?\(.+\)|(?=.*\dpx)(?:(?:-?(?:\d*\.)?\d+(?:px|%)|auto|\[[^\]]*\])(?:,?\s+|$))+)$/i;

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

// A property to be set on an element, with its value.
type PendingStyle = [HTMLElement, string, string];

function frozenStyles(
  element: Element,
  declaration: CSSStyleDeclaration,
  freezeRootPercentages = false
): PendingStyle[] {
  if (!(element instanceof HTMLElement)) return [];
  const computed = getComputedStyle(element);
  const frozen: PendingStyle[] = [];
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
    frozen.push([element, property, resolved]);
  }
  return frozen;
}

// A nested rule's selector is relative to its parent rule.
function nestedSelector(selector: string, parent: string): string {
  if (!parent) return selector;
  return selector.includes("&") ? selector.replace(/&/g, `:is(${parent})`) : `:is(${parent}) ${selector}`;
}

function neutralizedPageBreaks(element: Element, declaration: CSSStyleDeclaration): PendingStyle[] {
  if (!(element instanceof HTMLElement)) return [];
  return FORCED_PAGE_BREAK_PROPERTIES
    .filter((property) => FORCED_PAGE_BREAK_VALUES.has(declaration.getPropertyValue(property).trim().toLowerCase()))
    .map((property) => [element, property, "auto"]);
}

// A rule that may size something by the viewport or force a page break.
interface CandidateRule {
  selector: string;
  style: CSSStyleDeclaration;
  viewport: boolean;
  pageBreak: boolean;
}

const CANDIDATE_TEXT = /var\(|break-(?:before|after)|page-break/i;
const HEIGHT_PROPERTY = /^(?:min-|max-)?(?:height|block-size)$/;

function candidateRule(selector: string, style: CSSStyleDeclaration, includePercentages: boolean): CandidateRule | null {
  // Most rules hold nothing of interest; one look at their text is enough.
  const text = style.cssText;
  if (!hasViewportUnitToken(text) && !CANDIDATE_TEXT.test(text) && !(includePercentages && text.includes("%"))) return null;
  const viewport = VIEWPORT_LAYOUT_PROPERTIES.some((property) => {
    const value = style.getPropertyValue(property);
    return value.includes("var(") || hasViewportUnitToken(value) ||
      (includePercentages && HEIGHT_PROPERTY.test(property) && value.includes("%"));
  });
  const pageBreak = FORCED_PAGE_BREAK_PROPERTIES.some((property) =>
    FORCED_PAGE_BREAK_VALUES.has(style.getPropertyValue(property).trim().toLowerCase())
  );
  return viewport || pageBreak ? { selector, style, viewport, pageBreak } : null;
}

// Whether a selector in a shadow tree styles the element that holds the tree.
function selectsHost(selector: string): boolean {
  const flat = selector.replace(/\((?:[^()]|\([^()]*\))*\)/g, "");
  return !flat.includes("::") && /(?:^|,)\s*:host[^\s,>+~]*\s*(?:,|$)/.test(flat);
}

export function innerRules(rule: CSSRule): CSSRuleList | undefined {
  try {
    return (rule as CSSGroupingRule).cssRules;
  } catch {
    // Some browser-managed rule groups cannot be inspected from an isolated world.
    return undefined;
  }
}

export async function freezeViewportDependentSizing(
  state: PagePreparationState,
  signal: AbortSignal,
  startedAt: number,
  freezeRootPercentages: boolean
): Promise<FreezeResult> {
  // Everything is read before anything is written: a value read after a change
  // costs a new layout of the whole page.
  const frozen: PendingStyle[] = [];
  const pageBreaks: PendingStyle[] = [];
  const settled = new Map<MediaList, { original: string; matches: boolean }>();
  let inaccessibleStyleSheets = 0;
  let deadline = performance.now() + 40;
  const pause = async (): Promise<void> => {
    throwIfCanceled(signal);
    throwIfPreparationTimedOut(startedAt);
    if (performance.now() < deadline) return;
    await yieldToBrowser(signal);
    deadline = performance.now() + 40;
  };

  // Whether a condition holds in the window. One on its height or orientation
  // is settled here: in print, the sheet counts as a very tall window.
  const holds = (media: MediaList): boolean => {
    const original = media.mediaText;
    const { matches } = matchMedia(original);
    if (/height|orientation|aspect-ratio/.test(original)) settled.set(media, { original, matches });
    return matches;
  };

  const collect = async (rules: CSSRuleList, candidates: CandidateRule[], parentSelector = ""): Promise<void> => {
    for (const rule of Array.from(rules)) {
      await pause();
      if (rule instanceof CSSMediaRule && !holds(rule.media)) continue;
      if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue;
      if (rule instanceof CSSImportRule) {
        if (holds(rule.media) && rule.styleSheet) candidates.push(...await candidatesOf(rule.styleSheet));
        continue;
      }
      // Declarations between nested rules form a rule without a selector.
      const selector = rule instanceof CSSStyleRule ? nestedSelector(rule.selectorText, parentSelector) : parentSelector;
      const inner = innerRules(rule);
      if (inner?.length) await collect(inner, candidates, selector);
      const style = (rule as CSSStyleRule).style as CSSStyleDeclaration | undefined;
      const candidate = selector && style ? candidateRule(selector, style, freezeRootPercentages) : null;
      if (candidate) candidates.push(candidate);
    }
  };

  // Components often share one sheet between thousands of shadow trees, so
  // each sheet is read only once.
  const collected = new Map<CSSStyleSheet, CandidateRule[]>();
  const candidatesOf = async (sheet: CSSStyleSheet): Promise<CandidateRule[]> => {
    const known = collected.get(sheet);
    if (known) return known;
    const candidates: CandidateRule[] = [];
    collected.set(sheet, candidates);
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      inaccessibleStyleSheets += 1;
      return candidates;
    }
    await collect(rules, candidates);
    return candidates;
  };

  const roots = pageRoots();
  for (const root of roots) {
    for (const sheet of [...Array.from(root.styleSheets), ...root.adoptedStyleSheets]) {
      if (sheet.disabled || !holds(sheet.media)) continue;
      for (const { selector, style, viewport, pageBreak } of await candidatesOf(sheet)) {
        await pause();
        let matches: Element[];
        try {
          matches = Array.from(root.querySelectorAll(selector));
        } catch {
          continue;
        }
        if (root instanceof ShadowRoot && selectsHost(selector)) matches.push(root.host);
        for (const element of matches) {
          if (viewport) frozen.push(...frozenStyles(element, style, freezeRootPercentages));
          if (pageBreak) pageBreaks.push(...neutralizedPageBreaks(element, style));
        }
      }
    }
  }

  for (const element of roots.flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>("[style]")))) {
    await pause();
    frozen.push(...frozenStyles(element, element.style, freezeRootPercentages));
    pageBreaks.push(...neutralizedPageBreaks(element, element.style));
  }

  for (const [element, property, value] of [...frozen, ...pageBreaks]) applyTemporaryStyle(state, element, property, value);
  for (const [media, { original, matches }] of settled) {
    state.mediaChanges.push([media, original]);
    media.mediaText = matches ? "all" : "not all";
  }
  return { frozen: frozen.length, forcedPageBreaksNeutralized: pageBreaks.length, inaccessibleStyleSheets };
}

// Viewport-sized boxes that stylesheets cannot reveal (cross-origin sheets,
// script-set sizes) still follow the viewport, and printing uses the paper as
// the viewport. Preparation records the screen lengths; when a print comes out
// longer than the page, the background lays the page out with a taller
// viewport and every length that moved is pinned to its screen value. They
// cannot be read after a print: Chrome leaves viewport units at the size of the
// paper until the viewport changes.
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

// Returns how many lengths had moved since they were recorded.
export function freezeViewportSizes(): number {
  const state = peekPageState();
  const snapshot = viewportSizeSnapshot;
  viewportSizeSnapshot = null;
  if (!state || !snapshot) return 0;
  const changes: PendingStyle[] = [];
  for (const element of elementsForViewportSizes()) {
    const before = snapshot.get(element);
    if (!before) continue;
    const style = getComputedStyle(element);
    VIEWPORT_SIZED_PROPERTIES.forEach((property, index) => {
      const value = before[index]!;
      if (!FREEZABLE_VALUE.test(value) || style.getPropertyValue(property) === value) return;
      // Automatic margins follow the boxes around them, and after a late image
      // Chrome can call them 0: a centered column would move to the edge.
      if (property.startsWith("margin") && String(element.computedStyleMap().get(property)) === "auto") return;
      changes.push([element, property, value]);
      if (property === "height") changes.push([element, "min-height", value], [element, "max-height", value]);
    });
  }
  // Measure everything first, then write, so pinning one box cannot hide another.
  for (const [element, property, value] of changes) applyTemporaryStyle(state, element, property, value);
  return changes.length;
}
