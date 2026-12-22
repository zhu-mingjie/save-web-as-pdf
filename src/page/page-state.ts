import type { AnimationSettler } from "./reveal";

export interface TemporaryStyleChange {
  element: HTMLElement;
  property: string;
  originalValue: string;
  originalPriority: string;
  appliedValue: string;
  appliedPriority: string;
}

export interface TemporaryAttributeChange {
  element: Element;
  name: string;
  originalValue: string | null;
  appliedValue: string;
}

export interface PagePreparationState {
  scrollX: number;
  scrollY: number;
  // The scrolling pane of a page whose window stays still, and its position.
  pane?: { element: HTMLElement; top: number; left: number };
  styleElement: HTMLStyleElement;
  styleChanges: TemporaryStyleChange[];
  attributeChanges: TemporaryAttributeChange[];
  nodes: HTMLElement[];
  fonts: FontFace[];
  animations?: AnimationSettler;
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
