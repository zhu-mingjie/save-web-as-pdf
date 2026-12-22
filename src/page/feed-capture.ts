// Bounded capture of infinite-scroll and masonry feeds.
//
// Many feeds (X, Instagram, Weibo, Pinterest and similar) render only the items
// near the viewport: while scrolling down they remove or recycle the items above
// and keep an estimated total height. Printing such a page afterwards shows only
// the last rendered window inside a long blank area. The recorder keeps a copy
// of every item it sees near the viewport, with the item's position inside its
// list container. If a container turns out to drop or recycle items it had
// shown, export rebuilds that container from the recorded copies, so the PDF
// contains exactly the captured range, in order, without duplicates or the
// feed's estimated empty height.

import { strengthOf } from "./reveal";
import type { Scroller } from "./scroller";

const MIN_ITEM_HEIGHT_PX = 24;
// Rows of a list that clearly renders only a part of itself, such as the lines
// of a code viewer.
const MIN_ROW_HEIGHT_PX = 8;
const MIN_ITEM_WIDTH_PX = 40;
const MIN_CONTAINER_ITEMS = 3;
const MIN_LOST_ITEMS = 3;
const POSITION_TOLERANCE_PX = 2;
const ANCESTOR_SPACER_DEPTH = 3;
// Feed items are about a screen tall; larger children are page sections.
const MAX_ITEM_HEIGHT_VIEWPORTS = 3;
// A gap between captured items larger than this is space the feed reserved for
// items that were never captured; it is closed in the export.
const MAX_GAP_VIEWPORTS = 0.5;

interface Position {
  // From the start of the scrolled content: the box of a list may move along
  // while it is scrolled.
  top: number;
  // From the left edge of the list.
  left: number;
  width: number;
  height: number;
}

interface RecordedItem extends Position {
  clone: HTMLElement;
  signature: string;
  // How visible the item was when it was copied.
  strength: number;
  source: WeakRef<Element>;
  lost: boolean;
  effective: boolean;
  // The sample in which it was last seen.
  batch: number;
}

interface ContainerRecord {
  container: HTMLElement;
  items: RecordedItem[];
  byElement: WeakMap<Element, RecordedItem>;
  lost: number;
  batch: number;
}

// What an element near the viewport shows now.
interface SeenItem extends Position {
  child: Element;
  // A heading that stays in view while the rows below it pass.
  sticky: boolean;
  signature: string;
  effective: boolean;
  strength: number;
}

const inOrder = (a: Position, b: Position) => a.top - b.top || a.left - b.left;
const isAt = (a: Position, b: Position) =>
  Math.abs(a.top - b.top) <= POSITION_TOLERANCE_PX && Math.abs(a.left - b.left) <= POSITION_TOLERANCE_PX;

export interface FeedAssembly {
  replacements: HTMLElement[];
  capturedItems: number;
}

export interface FeedStatistics {
  containers: number;
  virtualizedContainers: number;
  capturedItems: number;
  lostItems: number;
}

function itemSignature(element: Element): { signature: string; effective: boolean } {
  const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
  const media = Array.from(element.querySelectorAll("img, video, source"))
    .slice(0, 4)
    .map((node) => (node as HTMLImageElement).currentSrc || node.getAttribute("src") || node.getAttribute("srcset") || node.getAttribute("poster") || "")
    .join("|");
  return { signature: `${text.length}:${text.slice(0, 160)}:${media}`, effective: text.length > 0 || media.length > 0 };
}

// Copies live in a document without a browsing context until they are used:
// there they load no media and run no custom-element constructors.
const inertDocument = document.implementation.createHTMLDocument("");

function cloneItem(element: Element): HTMLElement {
  const clone = inertDocument.importNode(element, true) as HTMLElement;
  // Copies are placed far below the viewport; load their images immediately.
  for (const image of Array.from(clone.querySelectorAll("img"))) image.loading = "eager";
  if (clone instanceof HTMLImageElement) clone.loading = "eager";
  // A copied table row stands outside its table, which gave the cells their size.
  if (getComputedStyle(element).display === "table-row") {
    for (const [index, cell] of Array.from(element.children).entries()) {
      const { width, height } = cell.getBoundingClientRect();
      const styles = { ...cellWidth(width), height: `${height}px` };
      for (const [property, value] of Object.entries(styles)) (clone.children[index] as HTMLElement).style.setProperty(property, value, "important");
    }
  }
  return clone;
}

const cellWidth = (width: number) =>
  ({ "box-sizing": "border-box", width: `${width}px`, "min-width": `${width}px`, "max-width": `${width}px` });

// The cells of a table outside one of its sections, such as its head.
function otherCells(section: Element): HTMLElement[] {
  const table = section.closest("table");
  return Array.from(table?.querySelectorAll<HTMLElement>("th, td") ?? [])
    .filter((cell) => !section.contains(cell) && cell.closest("table") === table);
}

interface Child {
  child: Element;
  rect: DOMRect;
}

const childrenOf = (list: Element): Child[] =>
  Array.from(list.children, (child) => ({ child, rect: child.getBoundingClientRect() }));

// An element that holds nothing and only takes up space, such as the spacer rows
// that stand for the rest of a table.
function isSpace(element: Element): boolean {
  if (element.childElementCount > 1 || /^(?:IMG|VIDEO|CANVAS|SVG|IFRAME|OBJECT|EMBED)$/i.test(element.tagName)) return false;
  const inner = element.firstElementChild;
  return inner ? isSpace(inner) && !element.textContent?.trim() : !element.textContent?.trim();
}

const isSpacer = ({ child, rect }: Child) => rect.height >= window.innerHeight / 2 && isSpace(child);

// A box with much space before or after what it holds is a list that renders
// only the items in view. These can be one or two large ones, or many small
// ones. The space can also be around the box of the items.
function showsOnlyPart(list: Element, box: DOMRect, children: Child[]): boolean {
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const entry of children) {
    if (entry.rect.height === 0 || isSpacer(entry)) continue;
    top = Math.min(top, entry.rect.top);
    bottom = Math.max(bottom, entry.rect.bottom);
  }
  if (top > bottom) return false;
  if (Math.max(top - box.top, box.bottom - bottom) >= window.innerHeight) return true;
  const outer = list.parentElement;
  if (!outer || outer === document.body || outer === document.documentElement || outer.childElementCount > 3) return false;
  const siblings = childrenOf(outer);
  return siblings.every((entry) => entry.child === list || isSpacer(entry) || entry.rect.height === 0) &&
    showsOnlyPart(outer, outer.getBoundingClientRect(), [{ child: list, rect: box }]);
}

function isListContainer(element: Element): boolean {
  if (element.childElementCount < 2 || !(element instanceof HTMLElement) || element.closest("[data-swp-extension-root]")) return false;
  return element.childElementCount >= MIN_CONTAINER_ITEMS || showsOnlyPart(element, element.getBoundingClientRect(), childrenOf(element));
}

// Rows without text or media before the first and after the last one with some
// may be the spacers of a list.
function withoutSpaceAtEnds<Row extends { effective: boolean }>(rows: Row[]): Row[] {
  let [start, end] = [0, rows.length];
  while (start < end && !rows[start]!.effective) start += 1;
  while (end > start && !rows[end - 1]!.effective) end -= 1;
  return rows.slice(start, end);
}

// The recorded items that the elements of a list show now. Moves what is out of
// view along with them.
function matchItems(record: ContainerRecord, seen: SeenItem[]): Map<SeenItem, RecordedItem> {
  const matched = new Map<SeenItem, RecordedItem>();
  // Usually an element stays with its item, even if that moves or changes.
  let reused = false;
  for (const entry of seen) {
    const known = record.byElement.get(entry.child);
    if (!known || known.lost) continue;
    if (isAt(known, entry) || known.signature === entry.signature) matched.set(entry, known);
    else reused = true;
  }
  // Lists that reuse their elements for other items, or make all of them anew,
  // still show a part of what they showed before. Texts can repeat and places
  // can shift by a few pixels, so the whole sequence has to fit.
  const anew = matched.size === 0;
  const now = withoutSpaceAtEnds(seen.filter((entry) => !entry.sticky).sort(inOrder));
  if ((reused || anew) && now.length > 0) {
    const headings = new Set([...matched].filter(([entry]) => entry.sticky).map(([, item]) => item));
    const before = withoutSpaceAtEnds(record.items.filter((item) => item.batch === record.batch && !headings.has(item)).sort(inOrder));
    let best: { start: number; drift: number } | undefined;
    // The first of now is the one at this place before or, after a step upwards,
    // above all of them. In that case a third has to be there again: when a chat
    // adds older messages everything moves far, and a few rows can look the same.
    const upwards = Math.floor(now.length - Math.min(now.length, before.length) / 3);
    for (let start = -upwards; start < before.length; start += 1) {
      const first = Math.max(0, -start);
      const drift = Math.abs((before[start + first]?.top ?? Number.NaN) - (now[first]?.top ?? Number.NaN));
      if (!(drift < (best?.drift ?? Number.POSITIVE_INFINITY))) continue;
      if (now.slice(first, before.length - start).every((entry, index) => before[start + first + index]!.signature === entry.signature)) best = { start, drift };
    }
    if (best) {
      for (const entry of now) matched.delete(entry);
      now.forEach((entry, index) => {
        const item = before[best.start + index];
        if (item) matched.set(entry, item);
      });
    }
  }
  keepAdjacent(record, matched);
  // Items that come back where they were or, in a list made anew, elsewhere.
  const others = seen.filter((entry) => !matched.has(entry));
  if (others.length === 0) return matched;
  const taken = new Set(matched.values());
  const bySignature = new Map<string, RecordedItem[]>();
  for (const item of record.items) {
    const known = bySignature.get(item.signature);
    if (known) known.push(item);
    else bySignature.set(item.signature, [item]);
  }
  for (const entry of others) {
    const alike = (bySignature.get(entry.signature) ?? []).filter((item) => !taken.has(item));
    const item = alike.find((item) => isAt(item, entry)) ?? (anew && entry.effective && alike.length === 1 && alike[0]!.lost ? alike[0] : undefined);
    if (item) { matched.set(entry, item); taken.add(item); }
  }
  return matched;
}

// Lists that guess the height of the rows they leave out move the others when
// they learn the real one, and images that load above a list move all of it.
// What left the page before stays next to what is still there.
function keepAdjacent(record: ContainerRecord, matched: Map<SeenItem, RecordedItem>): void {
  const moves = [...matched].filter(([entry]) => !entry.sticky).sort(([a], [b]) => inOrder(a, b))
    .map(([entry, item]) => ({ left: entry.left, top: item.top, drift: entry.top - item.top }));
  const first = moves[0];
  const last = moves.at(-1);
  if (!first || !last || moves.every(({ drift }) => Math.abs(drift) <= POSITION_TOLERANCE_PX)) return;
  const oneColumn = moves.every(({ left }) => Math.abs(left - first.left) <= POSITION_TOLERANCE_PX);
  const together = moves.every(({ drift }) => Math.abs(drift - first.drift) <= POSITION_TOLERANCE_PX);
  if (!oneColumn && !together) return;
  const present = new Set(matched.values());
  for (const item of record.items) {
    if (present.has(item)) continue;
    if (together || item.top < first.top) item.top += first.drift;
    else if (item.top > last.top) item.top += last.drift;
  }
}

export class FeedRecorder {
  constructor(private readonly scroller: Scroller) {}

  private readonly records = new Map<HTMLElement, ContainerRecord>();
  // Elements that can hold a list, found once and then kept current from DOM
  // mutations, so a sample does not walk the whole page.
  private candidates: Set<HTMLElement> | null = null;
  private observer: MutationObserver | null = null;
  private active = false;
  private virtualizing = false;
  private batch = 0;
  private readonly addedIn = new WeakMap<Element, number>();
  private appended: Array<{ element: Element; batch: number }> = [];

  // Whether the page changed since the last call.
  takeActivity(): boolean {
    if (this.observer) this.handleMutations(this.observer.takeRecords());
    const active = this.active;
    this.active = false;
    return active;
  }

  // Whether items were recently added at the end of an existing list, below a
  // document position. Replaced placeholders, sections filled in place and
  // advertisements between paragraphs are not appended items.
  appendedBelow(top: number): boolean {
    if (this.observer) this.handleMutations(this.observer.takeRecords());
    this.appended = this.appended.filter((item) => item.batch >= this.batch - 3);
    const lists = new Map<Element, Set<number>>();
    for (const { element, batch } of this.appended) {
      const list = element.parentElement;
      if (list) lists.set(list, (lists.get(list) ?? new Set<number>()).add(batch));
    }
    return Array.from(lists).some(([list, batches]) => Array.from(batches).some((batch) => this.grewAtEnd(list, batch, top)));
  }

  // Looks at the children once, from the end: a list can get thousands at once.
  private grewAtEnd(list: Element, batch: number, top: number): boolean {
    let found = false;
    let olderAfter = 0;
    for (let child = list.lastElementChild; child && olderAfter <= 2; child = child.previousElementSibling) {
      const addedIn = this.addedIn.get(child) ?? 0;
      if (addedIn < batch) {
        if (found) return true;
        olderAfter += 1;
      } else if (addedIn === batch && !found) {
        const rect = child.getBoundingClientRect();
        found = rect.height >= MIN_ITEM_HEIGHT_PX && this.scroller.locate(rect.top) >= top;
      }
    }
    return false;
  }

  private addCandidates(root: Element): void {
    const candidates = this.candidates!;
    if (isListContainer(root)) candidates.add(root as HTMLElement);
    for (const element of Array.from(root.querySelectorAll("*"))) {
      if (isListContainer(element)) candidates.add(element as HTMLElement);
    }
  }

  private watchCandidates(): Set<HTMLElement> {
    if (this.candidates) return this.candidates;
    this.candidates = new Set();
    this.addCandidates(document.body);
    this.observer = new MutationObserver((mutations) => this.handleMutations(mutations));
    this.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcset"] });
    return this.candidates;
  }

  private handleMutations(mutations: MutationRecord[]): void {
    if (!this.candidates) return;
    if (mutations.length > 0) this.active = true;
    for (const mutation of mutations) {
      if (mutation.target instanceof Element && isListContainer(mutation.target)) this.candidates.add(mutation.target as HTMLElement);
      for (const node of Array.from(mutation.addedNodes)) {
        if (!(node instanceof Element)) continue;
        this.addCandidates(node);
        this.addedIn.set(node, this.batch);
        this.appended.push({ element: node, batch: this.batch });
      }
    }
  }

  // Stops watching the page; recorded items stay available for export.
  dispose(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.candidates = null;
  }

  // Records the list items near the viewport. Returns how many new items with
  // text or media appeared since the previous sample.
  sample(): number {
    const viewportTop = -window.innerHeight * 0.5;
    const viewportBottom = window.innerHeight * 1.5;
    let effectiveNewItems = 0;
    this.batch += 1;

    for (const record of this.records.values()) this.detectLostItems(record);

    const candidates = this.watchCandidates();
    // Changes not yet delivered to the observer callback.
    if (this.observer) this.handleMutations(this.observer.takeRecords());
    for (const container of Array.from(candidates)) {
      if (!container.isConnected) {
        candidates.delete(container);
        continue;
      }
      const containerRect = container.getBoundingClientRect();
      if (containerRect.width < MIN_ITEM_WIDTH_PX) continue;
      // A list entirely outside the sampled band has no item to record.
      if (containerRect.bottom < viewportTop || containerRect.top > viewportBottom) continue;
      const all = childrenOf(container);
      const partial = showsOnlyPart(container, containerRect, all);
      const minHeight = partial ? MIN_ROW_HEIGHT_PX : MIN_ITEM_HEIGHT_PX;
      const maxHeight = window.innerHeight * MAX_ITEM_HEIGHT_VIEWPORTS;
      const children = all.filter((entry) => entry.rect.height >= minHeight && entry.rect.height <= maxHeight &&
        entry.rect.width >= MIN_ITEM_WIDTH_PX && !isSpacer(entry));
      // A list once found may show fewer items at another scroll position. At
      // first, a single box between spacers is rather the box of the items.
      let record = this.records.get(container);
      const minimum = record ? 1 : partial ? 2 : MIN_CONTAINER_ITEMS;
      if (children.length < minimum || (!record && children.filter(({ child }) => !isSpace(child)).length < minimum)) continue;
      const seen = children.filter(({ rect }) => rect.bottom >= viewportTop && rect.top <= viewportBottom).map(({ child, rect }): SeenItem => {
        const style = getComputedStyle(child);
        return {
          child, top: this.scroller.locate(rect.top), left: rect.left - containerRect.left, width: rect.width, height: rect.height,
          ...itemSignature(child), strength: strengthOf(style), sticky: style.position === "sticky"
        };
      });
      if (seen.length === 0) continue;
      if (!record) {
        record = { container, items: [], byElement: new WeakMap(), lost: 0, batch: 0 };
        this.records.set(container, record);
      }
      const matched = matchItems(record, seen);
      const present = new Set(matched.values());
      for (const { child } of seen) {
        const known = record.byElement.get(child);
        // The element was reused for another item: the old one left the page.
        if (known && !known.lost && !present.has(known)) { known.lost = true; record.lost += 1; }
      }
      for (const entry of seen) {
        const { child, sticky, ...look } = entry;
        const item = matched.get(entry);
        // Its own place is the first one at which it was seen.
        if (item && sticky) look.top = Math.min(look.top, item.top);
        if (!item) {
          const added: RecordedItem = { ...look, clone: cloneItem(child), source: new WeakRef(child), lost: false, batch: this.batch };
          record.items.push(added);
          record.byElement.set(child, added);
          if (entry.effective) effectiveNewItems += 1;
          continue;
        }
        // Feeds may empty an item that is far from the view and keep its space.
        if (item.effective && !entry.effective) {
          if (!item.lost) { item.lost = true; record.lost += 1; }
          continue;
        }
        // Keep the latest rendering (loaded images, expanded text), and the one
        // of an item made visible after it was measured.
        const sameElement = record.byElement.get(child) === item;
        const renew = !sameElement || item.signature !== entry.signature || entry.strength > item.strength;
        Object.assign(item, look, renew ? { clone: cloneItem(child) } : { strength: item.strength }, { batch: this.batch });
        if (item.lost) { item.lost = false; record.lost -= 1; }
        if (!sameElement) { item.source = new WeakRef(child); record.byElement.set(child, item); }
      }
      record.batch = this.batch;
    }
    return effectiveNewItems;
  }

  private detectLostItems(record: ContainerRecord): void {
    for (const item of record.items) {
      if (item.lost) continue;
      const source = item.source.deref();
      if (!source || !source.isConnected || source.parentElement !== record.container) {
        item.lost = true;
        record.lost += 1;
      }
    }
  }

  // Items worth exporting. One with text or media is dropped if a later one took
  // its place. One without either is space, such as a placeholder or the spacer
  // row of a table, and gives way to any item in its place.
  private exportableItems(record: ContainerRecord): RecordedItem[] {
    const overlaps = (a: RecordedItem, b: RecordedItem) => {
      const vertical = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
      const horizontal = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
      return vertical > Math.min(a.height, b.height) * 0.5 && horizontal > Math.min(a.width, b.width) * 0.5;
    };
    // Only neighbours can overlap; there may be thousands of items.
    const order = record.items.map((item, index) => ({ item, index })).sort((a, b) => a.item.top - b.item.top);
    const dropped = new Set<RecordedItem>();
    const givesWay = (a: { item: RecordedItem; index: number }, b: { item: RecordedItem; index: number }) =>
      a.item.effective ? b.item.effective && b.index > a.index : b.item.effective || b.index > a.index;
    for (const [position, current] of order.entries()) {
      for (let next = position + 1; next < order.length && order[next]!.item.top < current.item.top + current.item.height; next += 1) {
        if (!overlaps(current.item, order[next]!.item)) continue;
        if (givesWay(current, order[next]!)) dropped.add(current.item);
        if (givesWay(order[next]!, current)) dropped.add(order[next]!.item);
      }
    }
    const items = record.items.filter((item) => !dropped.has(item));
    // Placeholders after the last item with text or media are where the feed
    // stopped delivering content; they are not part of the captured range.
    const lastEffectiveTop = Math.max(...items.filter((item) => item.effective).map((item) => item.top));
    return items.filter((item) => item.effective || item.top < lastEffectiveTop);
  }

  // Containers that removed or recycled items they had already shown, spread
  // over more than one viewport (a carousel replacing slides in place is not a feed).
  private virtualizedRecords(): ContainerRecord[] {
    for (const record of this.records.values()) this.detectLostItems(record);
    const candidates = Array.from(this.records.values()).filter((record) => {
      if (!record.container.isConnected || record.lost < MIN_LOST_ITEMS || record.items.length < MIN_CONTAINER_ITEMS + 1) return false;
      const items = this.exportableItems(record);
      if (items.filter((item) => item.lost).length < MIN_LOST_ITEMS) return false;
      const tops = items.map((item) => item.top);
      return Math.max(...tops) - Math.min(...tops) >= window.innerHeight;
    });
    // Rebuild only the outermost list; nested lists are copied with their items.
    return candidates.filter((record) => !candidates.some((other) => other !== record && other.container.contains(record.container)));
  }

  isVirtualizing(): boolean {
    this.virtualizing ||= this.virtualizedRecords().length > 0;
    return this.virtualizing;
  }

  statistics(): FeedStatistics {
    const virtualized = this.virtualizedRecords();
    return {
      containers: this.records.size,
      virtualizedContainers: virtualized.length,
      capturedItems: virtualized.reduce((sum, record) => sum + this.exportableItems(record).length, 0),
      lostItems: virtualized.reduce((sum, record) => sum + this.exportableItems(record).filter((item) => item.lost).length, 0)
    };
  }

  // Builds a static copy of each virtualized list from the recorded items and
  // hides the original list. The caller makes the changes and owns undoing them.
  assemble(
    setStyle: (element: HTMLElement, property: string, value: string) => void, hide: (element: HTMLElement) => void
  ): FeedAssembly {
    const assembly: FeedAssembly = { replacements: [], capturedItems: 0 };
    for (const record of this.virtualizedRecords()) {
      const items = this.exportableItems(record).sort((a, b) => a.top - b.top || a.left - b.left);
      // Close gaps the feed reserved for items that were never captured, so the
      // export has no blank blocks from estimated heights.
      const maxGap = window.innerHeight * MAX_GAP_VIEWPORTS;
      const gaps: number[] = [];
      let bottom = Number.NEGATIVE_INFINITY;
      for (const item of items) {
        const gap = item.top - bottom;
        if (gap >= 0 && gap <= maxGap) gaps.push(gap);
        bottom = Math.max(bottom, item.top + item.height);
      }
      gaps.sort((a, b) => a - b);
      const usualGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)]! : 0;
      const placed = new Map<RecordedItem, number>();
      let shift = Math.min(...items.map((item) => item.top));
      let reachedBottom = shift;
      for (const item of items) {
        const gap = item.top - reachedBottom;
        if (gap > maxGap) shift += gap - usualGap;
        placed.set(item, item.top - shift);
        reachedBottom = Math.max(reachedBottom, item.top + item.height);
      }
      const height = Math.max(...items.map((item) => placed.get(item)! + item.height));
      const replacement = record.container.cloneNode(false) as HTMLElement;
      replacement.dataset.swpFeedCapture = "true";
      for (const [property, value] of [
        ["position", "relative"], ["display", "block"], ["height", `${Math.ceil(height)}px`],
        ["min-height", "0px"], ["max-height", "none"], ["padding-top", "0px"], ["padding-bottom", "0px"],
        ["transform", "none"], ["overflow", "visible"], ["contain", "none"], ["content-visibility", "visible"]
      ] as const) replacement.style.setProperty(property, value, "important");
      for (const item of items) {
        const clone = item.clone;
        for (const [property, value] of [
          ["position", "absolute"], ["top", `${placed.get(item)}px`], ["left", `${item.left}px`],
          ["right", "auto"], ["bottom", "auto"], ["width", `${item.width}px`], ["height", `${item.height}px`],
          ["margin", "0px"], ["transform", "none"], ["box-sizing", "border-box"], ["overflow", "hidden"]
        ] as const) clone.style.setProperty(property, value, "important");
        replacement.append(clone);
      }
      // Without its own rows a table would give its columns other widths.
      const widths = otherCells(record.container).map((cell) => ({ cell, width: cell.getBoundingClientRect().width }));
      for (const { cell, width } of widths) for (const [property, value] of Object.entries(cellWidth(width))) setStyle(cell, property, value);
      const spaces = childrenOf(record.container.parentElement!).filter(({ child }) => child !== record.container && isSpace(child));
      record.container.after(replacement);
      hide(record.container);
      // Spacers around the list go with it. One without height now would get
      // some as soon as the page is back at its start.
      if (spaces.some(isSpacer)) {
        for (const entry of spaces) if (entry.child instanceof HTMLElement && (isSpacer(entry) || entry.rect.height === 0)) hide(entry.child);
      }
      // Estimated feed heights are often set inline on a wrapper around the list.
      let ancestor = record.container.parentElement;
      for (let depth = 0; ancestor && ancestor !== document.body && depth < ANCESTOR_SPACER_DEPTH; depth += 1) {
        const declared = Math.max(
          Number.parseFloat(ancestor.style.minHeight) || 0,
          Number.parseFloat(ancestor.style.height) || 0
        );
        if (declared > height + window.innerHeight) {
          setStyle(ancestor, "min-height", "0px");
          setStyle(ancestor, "height", "auto");
        }
        ancestor = ancestor.parentElement;
      }
      assembly.replacements.push(replacement);
      assembly.capturedItems += items.length;
    }
    return assembly;
  }
}
