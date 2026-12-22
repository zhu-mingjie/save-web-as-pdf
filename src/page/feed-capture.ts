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

interface RecordedItem {
  clone: HTMLElement;
  top: number;
  left: number;
  width: number;
  height: number;
  signature: string;
  // How visible the item was when it was copied.
  strength: number;
  source: WeakRef<Element>;
  lost: boolean;
  effective: boolean;
}

interface ContainerRecord {
  container: HTMLElement;
  items: RecordedItem[];
  byElement: WeakMap<Element, RecordedItem>;
  lost: number;
}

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
  return clone;
}

function isListContainer(element: Element): boolean {
  if (element.childElementCount < 2 || !(element instanceof HTMLElement) || element.closest("[data-swp-extension-root]")) return false;
  return element.childElementCount >= MIN_CONTAINER_ITEMS || showsOnlyPart(element);
}

// Two items in a box much taller than them: a list of large items that renders
// no more than what is in view.
function showsOnlyPart(list: HTMLElement): boolean {
  const { height } = list.getBoundingClientRect();
  if (list.childElementCount !== 2 || height < 2 * window.innerHeight) return false;
  return Array.from(list.children).reduce((sum, item) => sum + item.getBoundingClientRect().height, 0) < height / 2;
}

export class FeedRecorder {
  private readonly records = new Map<HTMLElement, ContainerRecord>();
  // Elements that can hold a list, found once and then kept current from DOM
  // mutations, so a sample does not walk the whole page.
  private candidates: Set<HTMLElement> | null = null;
  private observer: MutationObserver | null = null;
  private active = false;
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
  appendedBelow(top: number, scroller: Scroller): boolean {
    if (this.observer) this.handleMutations(this.observer.takeRecords());
    this.appended = this.appended.filter((item) => item.batch >= this.batch - 3);
    return this.appended.some(({ element, batch }) => {
      const older = (sibling: Element | null) => sibling !== null && (this.addedIn.get(sibling) ?? 0) < batch;
      let before = element.previousElementSibling;
      while (before && !older(before)) before = before.previousElementSibling;
      let after = 0;
      for (let next = element.nextElementSibling; next && after <= 2; next = next.nextElementSibling) if (older(next)) after += 1;
      const rect = element.getBoundingClientRect();
      return before !== null && after <= 2 && rect.height >= MIN_ITEM_HEIGHT_PX && scroller.locate(rect.top) >= top;
    });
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
      // A list once found may show fewer items at another scroll position.
      let record = this.records.get(container);
      const minimum = record || showsOnlyPart(container) ? 1 : MIN_CONTAINER_ITEMS;
      if (container.childElementCount < minimum) continue;
      const containerRect = container.getBoundingClientRect();
      if (containerRect.width < MIN_ITEM_WIDTH_PX) continue;
      // A list entirely outside the sampled band has no item to record.
      if (containerRect.bottom < viewportTop || containerRect.top > viewportBottom) continue;
      const maxItemHeight = window.innerHeight * MAX_ITEM_HEIGHT_VIEWPORTS;
      const children: Array<{ child: Element; rect: DOMRect }> = [];
      for (const child of container.children) {
        const rect = child.getBoundingClientRect();
        if (rect.height >= MIN_ITEM_HEIGHT_PX && rect.width >= MIN_ITEM_WIDTH_PX && rect.height <= maxItemHeight) children.push({ child, rect });
      }
      if (children.length < minimum) continue;

      for (const { child, rect } of children) {
        if (rect.bottom < viewportTop || rect.top > viewportBottom) continue;
        if (!record) {
          record = { container, items: [], byElement: new WeakMap(), lost: 0 };
          this.records.set(container, record);
        }
        const position = {
          top: rect.top - containerRect.top,
          left: rect.left - containerRect.left,
          width: rect.width,
          height: rect.height
        };
        const { signature, effective } = itemSignature(child);
        const strength = strengthOf(getComputedStyle(child));
        const known = record.byElement.get(child);
        if (known && !known.lost) {
          const moved = Math.abs(known.top - position.top) > POSITION_TOLERANCE_PX;
          if (!moved) {
            // Same item in place: keep the latest rendering (loaded images,
            // expanded text), and one made visible after it was measured.
            if (known.signature !== signature || strength > known.strength) {
              Object.assign(known, { clone: cloneItem(child), signature, strength, effective, ...position });
            }
            continue;
          }
          if (known.signature === signature) {
            Object.assign(known, position, strength > known.strength ? { clone: cloneItem(child), strength } : {});
            continue;
          }
          // The element was recycled for another item: the old item left the page.
          known.lost = true;
          record.lost += 1;
        }
        const samePlace = (item: RecordedItem) =>
          Math.abs(item.top - position.top) <= POSITION_TOLERANCE_PX && Math.abs(item.left - position.left) <= POSITION_TOLERANCE_PX;
        // A re-created element for an item already recorded: at the same place,
        // or, for an item that left the page, anywhere (feeds re-measure heights).
        const duplicate = record.items.find((item) => item.signature === signature && (samePlace(item) || (effective && item.lost)));
        if (duplicate) {
          duplicate.source = new WeakRef(child);
          duplicate.clone = cloneItem(child);
          Object.assign(duplicate, position, { effective, strength });
          if (duplicate.lost) { duplicate.lost = false; record.lost -= 1; }
          record.byElement.set(child, duplicate);
          continue;
        }
        const item: RecordedItem = { clone: cloneItem(child), signature, strength, source: new WeakRef(child), lost: false, effective, ...position };
        record.items.push(item);
        record.byElement.set(child, item);
        if (effective) effectiveNewItems += 1;
      }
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

  // Items worth exporting: an item later covered by another recorded item in
  // the same place (a placeholder replaced by real content) is dropped.
  private exportableItems(record: ContainerRecord): RecordedItem[] {
    const overlaps = (a: RecordedItem, b: RecordedItem) => {
      const vertical = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
      const horizontal = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
      return vertical > Math.min(a.height, b.height) * 0.5 && horizontal > Math.min(a.width, b.width) * 0.5;
    };
    const items = record.items.filter((item, index) =>
      !record.items.some((other, otherIndex) => otherIndex > index && overlaps(item, other))
    );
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
    return this.virtualizedRecords().length > 0;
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
  // hides the original list. The caller owns undoing both through page state.
  assemble(hide: (element: HTMLElement) => void, neutralizeSpacer: (element: HTMLElement) => void): FeedAssembly {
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
      let shift = Math.max(0, Math.min(...items.map((item) => item.top)));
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
      record.container.after(replacement);
      hide(record.container);
      // Estimated feed heights are often set inline on a wrapper around the list.
      let ancestor = record.container.parentElement;
      for (let depth = 0; ancestor && ancestor !== document.body && depth < ANCESTOR_SPACER_DEPTH; depth += 1) {
        const declared = Math.max(
          Number.parseFloat(ancestor.style.minHeight) || 0,
          Number.parseFloat(ancestor.style.height) || 0
        );
        if (declared > height + window.innerHeight) neutralizeSpacer(ancestor);
        ancestor = ancestor.parentElement;
      }
      assembly.replacements.push(replacement);
      assembly.capturedItems += items.length;
    }
    return assembly;
  }
}
