import type { AnimationSettler } from "./reveal";

export interface TemporaryStyleChange {
  element: HTMLElement;
  property: string;
  originalValue: string;
  originalPriority: string;
  appliedValue: string;
  appliedPriority: string;
  // Whether the element had a style attribute, which can be empty.
  hadStyle: boolean;
}

export interface TemporaryAttributeChange {
  element: Element;
  name: string;
  originalValue: string | null;
  appliedValue: string;
}

// Changes made to the page, in order. There can be thousands, so one that was
// made before is looked up by its element and name.
export class ChangeList<Change extends { element: Element }> {
  private readonly changes: Change[] = [];
  private readonly index = new WeakMap<Element, Map<string, Change>>();

  find(element: Element, name: string): Change | undefined {
    return this.index.get(element)?.get(name);
  }

  add(name: string, change: Change): void {
    this.changes.push(change);
    this.index.set(change.element, (this.index.get(change.element) ?? new Map<string, Change>()).set(name, change));
  }

  latestFirst(): Change[] {
    return [...this.changes].reverse();
  }
}

export interface PagePreparationState {
  scrollX: number;
  scrollY: number;
  // The scrolling pane of a page whose window stays still. A chat goes back to
  // its end, also when older messages were loaded meanwhile.
  pane?: { element: HTMLElement; atEnd: boolean };
  // Every box in the page that was scrolled, the pane in any case, and where to.
  scrolled: Array<{ element: Element; top: number; left: number }>;
  styleElement: HTMLStyleElement;
  styleChanges: ChangeList<TemporaryStyleChange>;
  attributeChanges: ChangeList<TemporaryAttributeChange>;
  // Conditions in style sheets that were settled for the export, as they were.
  mediaChanges: Array<[MediaList, string]>;
  nodes: HTMLElement[];
  fonts: FontFace[];
  animations?: AnimationSettler;
  heldLists?: MutationObserver;
}

let activeState: PagePreparationState | null = null;

export function setPageState(state: PagePreparationState): void {
  activeState = state;
}

export function takePageState(): PagePreparationState | null {
  const state = activeState;
  activeState = null;
  return state;
}

export function peekPageState(): PagePreparationState | null {
  return activeState;
}

export function hasPageState(): boolean {
  return activeState !== null;
}
