// Keeps lists as they were captured while the page goes on loading. A chat loads
// older messages for as long as its start is in view, and a feed in a pane that
// was unfolded has its end in view all the time: such pages never settle.
import { pageRoots } from "./page-roots";
import type { PagePreparationState } from "./page-state";
import { hideTemporarily } from "./preparation-support";
import { isInside } from "./scroller";

interface Change {
  added: HTMLElement[];
  // Whether content that was there before is gone.
  replaces: boolean;
}

// Leaves out what the page adds next to at least a window of older content:
// before it, or in a pane at either end. What replaces older content stays.
export function holdLists(state: PagePreparationState): MutationObserver {
  const late = new WeakSet<Node>();
  const observer = new MutationObserver((records) => {
    const removed = new Set(records.flatMap(({ removedNodes }) => Array.from(removedNodes)));
    const isMoved = (node: Node) => removed.has(node) && node.isConnected && !late.has(node);
    const changes = new Map<Element | ShadowRoot, Change>();
    for (const { target, addedNodes, removedNodes } of records) {
      if (!(target instanceof Element || target instanceof ShadowRoot)) continue;
      const change = changes.get(target) ?? { added: [], replaces: false };
      changes.set(target, change);
      for (const node of addedNodes) if (node instanceof HTMLElement && !isMoved(node) && !state.nodes.includes(node)) change.added.push(node);
      change.replaces ||= Array.from(removedNodes).some((node) => node instanceof HTMLElement && !late.has(node) && !isMoved(node));
    }
    for (const [list, { added, replaces }] of changes) {
      if (replaces || added.length === 0) continue;
      for (const node of added) late.add(node);
      const older = Array.from(list.children).filter((element) => !late.has(element));
      const last = older.at(-1)?.getBoundingClientRect();
      const inPane = !!state.pane && isInside(added[0]!, state.pane.element);
      for (const node of added) {
        const next = inPane ? older[0] : older.find((element) => node.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
        const first = next?.getBoundingClientRect();
        if (first && last && Math.max(first.bottom, last.bottom) - Math.min(first.top, last.top) >= window.innerHeight) hideTemporarily(state, node);
      }
    }
  });
  for (const root of pageRoots()) observer.observe(root, { childList: true, subtree: true });
  return observer;
}
