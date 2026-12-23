import type { ExportDecorations, Decoration } from "../shared/settings";
import { createSourcePageMetadata } from "../shared/filename";
import { isCanvasDark } from "./color-scheme";
import { pageRoots } from "./page-roots";
import type { PagePreparationState } from "./page-state";
import { applyTemporaryStyle } from "./preparation-support";

// Moves the page down to make room for the header. Bars and app frames that are
// positioned from the top of the window would stay and cover it.
function insertAbovePage(state: PagePreparationState, header: HTMLElement): void {
  const positioned = pageRoots()
    .flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>("*")))
    .filter((element) => element instanceof HTMLElement && /^(?:absolute|fixed)$/.test(getComputedStyle(element).position))
    .map((element) => ({ element, top: element.getBoundingClientRect().top }));
  // Chrome would scroll by the same distance to keep the view in place.
  applyTemporaryStyle(state, document.documentElement, "overflow-anchor", "none");
  document.documentElement.insertBefore(header, document.body);
  const height = header.getBoundingClientRect().height;
  const moved: Array<[HTMLElement, string]> = [];
  for (const { element, top } of positioned) {
    const offset = String(element.computedStyleMap().get("top"));
    if (offset === "auto" || Math.abs(element.getBoundingClientRect().top - top) > 0.5) continue;
    // Inside a box that is moved itself, only fixed ones do not come along.
    if (getComputedStyle(element).position === "absolute" && moved.some(([outer]) => outer.contains(element))) continue;
    moved.push([element, `calc(${offset} + ${height}px)`]);
  }
  for (const [element, offset] of moved) applyTemporaryStyle(state, element, "top", offset);
}

// Regular document flow: Chrome lays out metadata once, with the same searchable
// text/link pipeline as the body, before the common print-height plan is made.
export async function addDecorations(
  state: PagePreparationState, settings: ExportDecorations | undefined, signal: AbortSignal
): Promise<void> {
  if (!settings || (settings.header === "none" && settings.footer === "none")) return;
  signal.throwIfAborted();
  const metadata = createSourcePageMetadata(document.title, location.href);
  const family = `SWP_Metadata_${crypto.randomUUID().replaceAll("-", "")}`;
  if (!settings.fontBase64) throw new Error("metadata-font-missing");
  const bytes = Uint8Array.from(atob(settings.fontBase64), value => value.charCodeAt(0));
  const font = new FontFace(family, bytes.buffer);
  state.fonts.push(font);
  const loadedFont = await font.load();
  signal.throwIfAborted();
  document.fonts.add(loadedFont);
  // What a clipping body hides does not count.
  const clips = getComputedStyle(document.body).overflowX === "clip";
  const width = Math.max(document.documentElement.clientWidth, clips ? document.body.offsetWidth : document.body.scrollWidth);
  const color = isCanvasDark() ? "#aaa" : "#555";
  const make = (choice: Decoration): HTMLElement | null => {
    if (choice === "none") return null;
    const host = document.createElement("div");
    state.nodes.push(host);
    // Inline !important prevents page styles from making metadata fixed/repeated.
    for (const [property, value] of Object.entries({
      display: "block", position: "relative", width: `${width}px`,
      "box-sizing": "border-box", margin: "0", padding: "8px 12px",
      height: "auto", "min-height": "0", "max-height": "none",
      transform: "none", float: "none", "break-inside": "avoid",
      "page-break-inside": "avoid", overflow: "visible", "z-index": "auto"
    })) host.style.setProperty(property, value, "important");
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `:host { color: ${color}; } div { font: 12px/1.5 "${family}"; color: ${color}; overflow-wrap: anywhere; word-break: break-word; white-space: normal; } a { color: inherit; text-decoration: none; }`;
    shadow.append(style);
    if (choice === "url" || choice === "url-time") {
      const line = document.createElement("div");
      const link = document.createElement("a");
      // Canonical URL retains the original path while removing query/fragment;
      // Unicode hosts/paths use their valid ASCII URL encoding, never lossy fonts.
      link.href = metadata.url; link.textContent = metadata.url;
      line.append(link); shadow.append(line);
    }
    if (choice === "time" || choice === "url-time") {
      const line = document.createElement("div"); line.textContent = settings.timestamp; shadow.append(line);
    }
    return host;
  };
  const header = make(settings.header);
  if (header) insertAbovePage(state, header);
  // Body overflow may extend beyond its flow box. Locate the actual prepared
  // document bottom before adding the footer, then compensate only that gap.
  const root = document.documentElement;
  const contentBottom = Math.max(document.body.scrollHeight + document.body.getBoundingClientRect().top + scrollY,
    document.body.getBoundingClientRect().bottom + scrollY, root.scrollHeight);
  const footer = make(settings.footer);
  if (footer) {
    root.append(footer);
    const flowTop = footer.getBoundingClientRect().top + scrollY;
    footer.style.setProperty("margin-top", `${Math.max(0, contentBottom - flowTop)}px`, "important");
  }
}
