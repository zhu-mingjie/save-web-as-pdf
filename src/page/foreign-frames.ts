// Frames of other extensions, such as the menu of a password manager. Chrome does
// not let an extension debug a page that holds one, and ends the session when one
// is added. They are no part of the page, so they are taken out for the export and
// put back afterwards, where they load again.
import { pageRoots, shadowRootOf, type PageRoot } from "./page-roots";

const FOREIGN_FRAME = ["iframe[src", "frame[src", "embed[src", "object[data"]
  .map((start) => `${start}^="chrome-extension:" i]`).join(", ");
// An extension can answer every change with another one.
const MAX_CHANGES = 100;

interface RemovedFrame {
  frame: HTMLElement;
  parent: Node;
  next: Node | null;
}

interface EmptiedFrame {
  frame: HTMLElement;
  address: string;
  style: string | null;
}

let removed: RemovedFrame[] = [];
let emptied: EmptiedFrame[] = [];
let changes = 0;
let observer: MutationObserver | null = null;

const attributeOf = (frame: HTMLElement) => (frame.localName === "object" ? "data" : "src");
const addressOf = (frame: HTMLElement) => frame.getAttribute(attributeOf(frame))!;
const pathOf = (frame: HTMLElement) => addressOf(frame).split(/[?#]/)[0];

function remove(frame: HTMLElement): void {
  if (changes >= MAX_CHANGES || !frame.parentNode) return;
  changes += 1;
  removed.push({ frame, parent: frame.parentNode, next: frame.nextSibling });
  frame.remove();
}

// Changes a frame outside of the page and puts it in again at its place. What it was
// loading is given up for certain, and the history of the tab gets no new step.
function renew(frame: HTMLElement, change: () => void): void {
  const { parentNode, nextSibling } = frame;
  frame.remove();
  change();
  parentNode?.insertBefore(frame, nextSibling);
}

// Some extensions add their frame again as soon as it is gone. Such a frame stays
// where it is, empty and hidden, and takes the place of the first one.
function removeOrEmpty(frame: HTMLElement): void {
  if (!removed.some((old) => pathOf(old.frame) === pathOf(frame))) return remove(frame);
  if (changes >= MAX_CHANGES || !frame.parentNode) return;
  changes += 1;
  const address = addressOf(frame);
  const replaced = removed.findIndex((old) => addressOf(old.frame) === address && (old.parent === frame.parentNode || !old.parent.isConnected));
  if (replaced >= 0) removed.splice(replaced, 1);
  if (!emptied.some((old) => old.frame === frame)) emptied.push({ frame, address, style: frame.getAttribute("style") });
  renew(frame, () => {
    frame.setAttribute(attributeOf(frame), "about:blank");
    frame.style.setProperty("display", "none", "important");
  });
}

function watch(root: PageRoot): void {
  observer?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "data"] });
}

function checkAdded(records: MutationRecord[]): void {
  for (const element of records.flatMap(({ type, target, addedNodes }) => (type === "attributes" ? [target] : Array.from(addedNodes)))) {
    if (!(element instanceof Element)) continue;
    if (element.matches(FOREIGN_FRAME)) removeOrEmpty(element as HTMLElement);
    element.querySelectorAll<HTMLElement>(FOREIGN_FRAME).forEach(removeOrEmpty);
    for (const host of [element, ...element.querySelectorAll("*")]) {
      const root = shadowRootOf(host);
      if (!root) continue;
      root.querySelectorAll<HTMLElement>(FOREIGN_FRAME).forEach(removeOrEmpty);
      watch(root);
    }
  }
}

// Takes out the frames in the page, and from then on those that are added.
// Answers how many there have been so far. A page that Chrome refused is searched
// thoroughly.
export function takeOutForeignFrames(isRefused = false): number {
  observer ??= new MutationObserver(checkAdded);
  for (const root of pageRoots(isRefused)) {
    root.querySelectorAll<HTMLElement>(FOREIGN_FRAME).forEach(remove);
    watch(root);
  }
  return changes;
}

export function putBackForeignFrames(): void {
  observer?.disconnect();
  observer = null;
  for (const { frame, address, style } of emptied) {
    renew(frame, () => {
      frame.setAttribute(attributeOf(frame), address);
      if (style === null) frame.removeAttribute("style");
      else frame.setAttribute("style", style);
    });
  }
  for (const { frame, parent, next } of removed.reverse()) {
    if (!frame.isConnected) parent.insertBefore(frame, next?.parentNode === parent ? next : null);
  }
  removed = [];
  emptied = [];
  changes = 0;
}
