import { MAX_PAPER_INCHES, PDF_DPI } from "../shared/constants";
import { FULL_SCALE_POINTS_PER_CSS_PX, pdfDrawingScale, pdfFirstPageHasMarks } from "./pdf-scale";
import { userError } from "../shared/i18n";
import type { PageMetrics, PrepareResult } from "../shared/types";
import { DebuggerSession } from "./debugger-session";
import { pageMetrics } from "../shared/page-metrics";

interface LayoutMetricsResponse {
  cssContentSize?: { width: number; height: number };
  cssLayoutViewport?: { clientWidth: number; clientHeight: number };
}

// The layout viewport in the page's own CSS pixels (the visual viewport is not
// affected by a CSS zoom on the root). Recorded next to Chrome's figure so a
// unit mismatch between them shows in the diagnostics.
function pageViewport(): { width: number; height: number; devicePixelRatio: number } {
  const viewport = window.visualViewport;
  return {
    width: viewport ? viewport.width * viewport.scale : document.documentElement.clientWidth,
    height: viewport ? viewport.height * viewport.scale : document.documentElement.clientHeight,
    devicePixelRatio: window.devicePixelRatio
  };
}

interface PrintResponse {
  stream?: string;
}

interface ReadResponse {
  data: string;
  base64Encoded?: boolean;
  eof: boolean;
}

export interface PrintPlan {
  mode: "single-page" | "paginated";
  scale: number;
  paperWidth: number;
  paperHeights: number[];
  estimatedPageCount: number;
}

const MIN_PRINT_SCALE = 0.1;
const PAPER_WIDTH_PADDING_INCHES = 0.01;
// Chrome rounds the paper up to its own units. Multiples of this width, as most
// windows have (1280, 1440, 1536, 1920), are whole numbers of them. Without any
// padding the page's breakpoints then see the same width as on screen.
const WHOLE_WIDTH_PX = 32;
const MAX_ROUNDING_PADDING_INCHES = 0.1;
// The printed layout can be longer than the one on screen: a box gets a scroll
// bar, a line breaks elsewhere. The paper follows so far before the rest is cut
// off, and beyond a line or two only for text and images.
const LONGER_PAPER_PX = [20, 40, 80, 160, 320];
const LINE_OR_TWO_PX = 40;

interface PrintSizing {
  scale: number;
  paperWidth: number;
  scaledHeight: number;
}

function decodeBase64Chunk(value: string): Uint8Array {
  const decoded = atob(value);
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index += 1) bytes[index] = decoded.charCodeAt(index);
  return bytes;
}

function textChunk(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

async function readPdfStream(session: DebuggerSession, handle: string): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  try {
    while (true) {
      const part = await session.send<ReadResponse>("IO.read", { handle, size: 1_048_576 });
      const bytes = part.base64Encoded ? decodeBase64Chunk(part.data) : textChunk(part.data);
      if (bytes.length > 0) {
        chunks.push(bytes);
        totalLength += bytes.length;
      }
      if (part.eof) break;
    }
  } finally {
    try {
      await session.send("IO.close", { handle });
    } catch {
      // Closing is best-effort; detach below is the final safety net.
    }
  }

  const pdf = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    pdf.set(chunk, offset);
    offset += chunk.length;
  }
  return pdf;
}

export function countPdfPages(pdf: Uint8Array): number | undefined {
  const slash = 47;
  const type = [84, 121, 112, 101];
  const page = [80, 97, 103, 101];
  const isWhitespace = (byte: number) => byte === 0 || byte === 9 || byte === 10 || byte === 12 || byte === 13 || byte === 32;
  const matchesAt = (offset: number, pattern: number[]) => pattern.every((byte, index) => pdf[offset + index] === byte);
  let count = 0;

  for (let index = 0; index < pdf.length - 11; index += 1) {
    if (pdf[index] !== slash || !matchesAt(index + 1, type)) continue;
    let cursor = index + 1 + type.length;
    while (cursor < pdf.length && isWhitespace(pdf[cursor]!)) cursor += 1;
    if (pdf[cursor] !== slash || !matchesAt(cursor + 1, page)) continue;
    const boundary = pdf[cursor + 1 + page.length];
    if (boundary === undefined || isWhitespace(boundary) || boundary === 47 || boundary === 62) count += 1;
  }
  return count > 0 ? count : undefined;
}

export function isCompletePdfDocument(pdf: Uint8Array): boolean {
  const header = [37, 80, 68, 70, 45];
  if (pdf.length < header.length || !header.every((byte, index) => pdf[index] === byte)) return false;

  const eof = [37, 37, 69, 79, 70];
  const start = Math.max(header.length, pdf.length - 2048);
  for (let index = pdf.length - eof.length; index >= start; index -= 1) {
    if (eof.every((byte, offset) => pdf[index + offset] === byte)) return true;
  }
  return false;
}

function normalizeMetrics(metrics: LayoutMetricsResponse): PageMetrics {
  const size = metrics.cssContentSize;
  if (
    !size ||
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  ) {
    throw userError("errorMeasureWebpage");
  }
  return { width: Math.ceil(size.width * 100) / 100, height: Math.ceil(size.height * 100) / 100 };
}

function createPrintSizing({ width, height }: PageMetrics): PrintSizing | undefined {
  const widthInches = width / PDF_DPI;
  const maximumContentWidth = MAX_PAPER_INCHES - PAPER_WIDTH_PADDING_INCHES;
  const requiredScale = Math.min(1, maximumContentWidth / widthInches);
  if (!Number.isFinite(requiredScale) || requiredScale < MIN_PRINT_SCALE) return undefined;
  const padding = requiredScale === 1 && width % WHOLE_WIDTH_PX === 0 ? 0 : PAPER_WIDTH_PADDING_INCHES;

  return {
    scale: requiredScale,
    paperWidth: Math.min(MAX_PAPER_INCHES, widthInches * requiredScale + padding),
    scaledHeight: (height * requiredScale) / PDF_DPI
  };
}

// The captured range is split into the fewest pages that fit the paper limit,
// all of equal height, so the last page ends where the captured range ends and
// no page carries a blank remainder.
export function createPrintPlan(metrics: PageMetrics): PrintPlan | undefined {
  const sizing = createPrintSizing(metrics);
  if (!sizing) return undefined;

  const { scale, paperWidth, scaledHeight } = sizing;
  const maximumContentHeight = MAX_PAPER_INCHES - MAX_ROUNDING_PADDING_INCHES;
  const pageCount = Math.max(1, Math.ceil(scaledHeight / maximumContentHeight));
  const pageHeight = scaledHeight / pageCount;
  return {
    mode: pageCount === 1 ? "single-page" : "paginated",
    scale,
    paperWidth,
    paperHeights: [0.01, 0.04, MAX_ROUNDING_PADDING_INCHES].map((padding) => pageHeight + padding / pageCount),
    estimatedPageCount: pageCount
  };
}

export function isAcceptablePageCount(plan: PrintPlan, pageCount: number): boolean {
  return plan.mode === "paginated" ? pageCount >= plan.estimatedPageCount : pageCount === 1;
}

async function validatePreparedMetrics(tabId: number, printMetrics: PageMetrics, prepared: PrepareResult): Promise<void> {
  // DOM offset/scroll sizes and CDP content sizes differ for scaled or clipped
  // bodies. Compare DOM with DOM; use CDP separately to size the printed PDF.
  const results = await chrome.scripting.executeScript({ target: { tabId }, func: pageMetrics });
  const measured = results.find((entry) => entry.frameId === 0)?.result;
  if (!measured || !Number.isFinite(measured.width) || !Number.isFinite(measured.height) ||
      measured.width <= 0 || measured.height <= 0) throw userError("errorMeasureWebpage");
  const heightTolerance = Math.max(8, prepared.height * 0.002);
  const widthTolerance = Math.max(4, prepared.width * 0.002);
  if (
    Math.abs(measured.height - prepared.height) > heightTolerance ||
    Math.abs(measured.width - prepared.width) > widthTolerance
  ) {
    console.info("Save Web as PDF layout changed", {
      prepared: { width: prepared.width, height: prepared.height }, current: measured, printMetrics
    });
    throw userError("errorLayoutChanged");
  }
}

export interface PrintHooks {
  // Asks the page to pin lengths that moved away from their prepared screen
  // values back to them; answers how many it pinned.
  pinViewportSizes(): Promise<number>;
  // Describes, neutralizes (in two steps) or restores horizontal overflow
  // that can make Chrome shrink the printed page.
  horizontalOverflow?(action: "describe" | "step1" | "step2" | "undo"): Promise<unknown>;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function generatePdf(
  tabId: number,
  prepared: PrepareResult,
  hooks?: PrintHooks,
  session = new DebuggerSession(tabId)
): Promise<{ pdf: Uint8Array; optimizeLastPage: boolean; diagnostics: Record<string, unknown> }> {
  const attempts: Array<{
    scale: number;
    paperWidth: number;
    paperHeight: number;
    pageRanges?: string;
    pageCount?: number;
    durationMs: number;
  }> = [];
  try {
    await session.attach();
    await session.send("Page.enable");
    await session.send("Emulation.setEmulatedMedia", { media: "screen" });
    const layout = await session.send<LayoutMetricsResponse>("Page.getLayoutMetrics");
    const metrics = normalizeMetrics(layout);
    await validatePreparedMetrics(tabId, metrics, prepared);
    // Device metrics are set in unzoomed pixels, the page reports zoomed ones.
    const zoom = await chrome.tabs.getZoom(tabId).catch(() => 1);
    const viewports = {
      chrome: layout.cssLayoutViewport,
      page: (await chrome.scripting.executeScript({ target: { tabId }, func: pageViewport })).find((entry) => entry.frameId === 0)?.result
    };
    const tooLarge = () => userError("errorWebpageTooLarge", [
      String(Math.round(metrics.width)),
      String(Math.round(metrics.height)),
      String(MAX_PAPER_INCHES)
    ]);
    const fullPlan = createPrintPlan(metrics);
    if (!fullPlan) throw tooLarge();

    // The captured range ends at the DOM-measured content end. CDP and DOM
    // sizes can differ (zoomed roots), so apply it as a share of the height.
    const exportRatio = prepared.exportHeight && prepared.height > 0
      ? Math.min(1, prepared.exportHeight / prepared.height)
      : 1;
    const rangePlan = exportRatio < 1 ? createPrintPlan({ width: metrics.width, height: metrics.height * exportRatio }) : undefined;
    // A shortened range is exported only on a single page: across page breaks
    // the printed layout can move content, so there the whole document is kept.
    const plan = rangePlan?.mode === "single-page" ? rangePlan : fullPlan;
    const shortened = plan === rangePlan;

    const print = async (paperHeight: number, pageRanges?: string) => {
      const startedAt = performance.now();
      const result = await session.send<PrintResponse>("Page.printToPDF", {
        paperWidth: plan.paperWidth,
        paperHeight,
        marginTop: 0,
        marginBottom: 0,
        marginLeft: 0,
        marginRight: 0,
        printBackground: true,
        displayHeaderFooter: false,
        preferCSSPageSize: false,
        scale: plan.scale,
        ...(pageRanges ? { pageRanges } : {}),
        transferMode: "ReturnAsStream"
      });
      if (!result.stream) throw userError("errorMissingPdfStream");
      const pdf = await readPdfStream(session, result.stream);
      if (!isCompletePdfDocument(pdf)) throw userError("errorUnverifiedPageCount");
      const pageCount = countPdfPages(pdf);
      attempts.push({
        scale: plan.scale, paperWidth: plan.paperWidth, paperHeight, pageRanges, pageCount,
        durationMs: Math.round(performance.now() - startedAt)
      });
      if (pageCount === undefined) throw userError("errorUnverifiedPageCount");
      return { pdf, pageCount };
    };

    let pinnedViewportSizes = 0;
    const shrink: { measured?: number; overflow?: unknown; overflowAtPaperSize?: unknown; steps: Array<{ step: number; changed: unknown; scale?: number; pages?: number; kept: boolean; overflowAfter?: unknown }> } = { steps: [] };
    const isFullScale = (scale: number | undefined) =>
      scale === undefined || scale >= FULL_SCALE_POINTS_PER_CSS_PX * plan.scale * 0.99;

    // Chrome scales the whole page down (up to 1.5 times) when the printed
    // layout reaches past the paper width, leaving the lower part of the sheet
    // blank. Check the drawing scale; if it shrank, neutralize horizontal
    // overflow step by step, print again and keep the first full-scale result.
    type ShrinkStep = { step: number; changed: unknown; scale?: number; pages?: number; kept: boolean; overflowAfter?: unknown };
    let clippedAfterShrink = false;
    // A print that is back at full scale is accepted like a first print: on one
    // page if it fits (trying the paddings), otherwise its first page, which
    // holds the whole captured range, as for any print-only overflow.
    const acceptFullScale = async (attempt: ShrinkStep, paperHeight: number, pageRanges?: string) => {
      const retry = await print(paperHeight, pageRanges);
      attempt.scale = await pdfDrawingScale(retry.pdf);
      attempt.pages = retry.pageCount;
      if (attempt.scale === undefined || !isFullScale(attempt.scale)) return undefined;
      if (pageRanges || isAcceptablePageCount(plan, retry.pageCount)) return retry;
      if (plan.mode !== "single-page") return undefined;
      for (const height of plan.paperHeights.filter((height) => height !== paperHeight)) {
        const padded = await print(height);
        if (padded.pageCount === 1 && isFullScale(await pdfDrawingScale(padded.pdf))) return padded;
      }
      // Only drop what follows the first page when it draws nothing; otherwise
      // keep every page at full scale (the preview then fits the last one).
      const rest = await print(plan.paperHeights[0]!, "2-");
      if (await pdfFirstPageHasMarks(rest.pdf)) return retry;
      const first = await print(plan.paperHeights[0]!, "1");
      if (first.pageCount !== 1 || !isFullScale(await pdfDrawingScale(first.pdf))) return retry;
      clippedAfterShrink = true;
      return first;
    };

    const restoreFullScale = async (pdf: Uint8Array, pageCount: number, paperHeight: number, pageRanges?: string) => {
      shrink.measured = await pdfDrawingScale(pdf);
      if (isFullScale(shrink.measured) || !hooks) return { pdf, pageCount };
      // First pin lengths that follow the viewport (a width or position in
      // viewport-height units from a stylesheet that cannot be read).
      if (await pinViewportSizes().catch(() => false)) {
        const attempt: ShrinkStep = { step: 0, changed: pinnedViewportSizes, kept: false };
        shrink.steps.push(attempt);
        const accepted = await acceptFullScale(attempt, paperHeight, pageRanges);
        if (accepted) {
          attempt.kept = true;
          return accepted;
        }
      }
      if (!hooks.horizontalOverflow) return { pdf, pageCount };
      shrink.overflow = await hooks.horizontalOverflow("describe").catch((error) => String(error));
      // Also describe it with a viewport as tall as the paper, the size the
      // printed layout uses, to reveal what only grows there.
      const viewport = prepared.diagnostics.viewport;
      try {
        await session.send("Emulation.setDeviceMetricsOverride", {
          width: Math.round(viewport.width * zoom), height: Math.min(100_000, Math.round(paperHeight * PDF_DPI * zoom)), deviceScaleFactor: 0, mobile: false
        });
        await wait(250);
        shrink.overflowAtPaperSize = await hooks.horizontalOverflow("describe").catch((error) => String(error));
      } finally {
        await session.send("Emulation.clearDeviceMetricsOverride");
        await wait(150);
      }
      for (const step of [1, 2] as const) {
        await hooks.horizontalOverflow("undo");
        const changed = await hooks.horizontalOverflow(step === 1 ? "step1" : "step2");
        const attempt: ShrinkStep = { step, changed, kept: false };
        attempt.overflowAfter = await hooks.horizontalOverflow("describe").catch((error) => String(error));
        shrink.steps.push(attempt);
        try {
          await validatePreparedMetrics(tabId, metrics, prepared);
        } catch {
          break;
        }
        const accepted = await acceptFullScale(attempt, paperHeight, pageRanges);
        if (accepted) {
          attempt.kept = true;
          return accepted;
        }
      }
      await hooks.horizontalOverflow("undo");
      return { pdf, pageCount };
    };

    const done = async (printed: Uint8Array, printedPages: number, clipped: boolean, paperHeight: number, pageRanges?: string) => {
      const { pdf, pageCount } = await restoreFullScale(printed, printedPages, paperHeight, pageRanges);
      // Preparation figures travel with the PDF so the preview's console shows
      // the whole export in one record.
      const diagnostics = {
        plan, metrics, viewports, exportRatio, shortened, clipped: clipped || clippedAfterShrink, pinnedViewportSizes, shrink, attempts,
        preparation: prepared.diagnostics
      };
      if (clipped || pinnedViewportSizes > 0 || !isFullScale(shrink.measured) || pageCount > plan.estimatedPageCount) {
        console.info("Save Web as PDF print attempts", {
          ...diagnostics, captureMode: prepared.captureMode, prepared: prepared.diagnostics.prepared
        });
      }
      return {
        pdf,
        // Pages end exactly at the captured range unless printing moved content
        // onto an extra page; only then is the last page's height still open.
        optimizeLastPage: pageCount > plan.estimatedPageCount,
        diagnostics
      };
    };

    // The printed layout uses the paper as its viewport. Lengths that follow the
    // viewport but could not be pinned from stylesheets make it longer than the
    // screen layout; find them with a taller viewport, pin them, print again.
    const pinViewportSizes = async (): Promise<boolean> => {
      if (!hooks || pinnedViewportSizes > 0) return false;
      const viewport = prepared.diagnostics.viewport;
      await session.send("Emulation.setDeviceMetricsOverride", {
        width: Math.round(viewport.width * zoom), height: Math.round((viewport.height + 600) * zoom), deviceScaleFactor: 0, mobile: false
      });
      try {
        await wait(250);
        pinnedViewportSizes = await hooks.pinViewportSizes();
      } finally {
        await session.send("Emulation.clearDeviceMetricsOverride");
        await wait(150);
      }
      if (pinnedViewportSizes === 0) return false;
      await validatePreparedMetrics(tabId, metrics, prepared);
      return true;
    };

    // Chrome moves a whole line to the next page even if only a part of it does
    // not fit, so a few pixels can cost the end of the page.
    const printLonger = async () => {
      if (plan.mode !== "single-page") return undefined;
      for (const extra of LONGER_PAPER_PX) {
        const paperHeight = plan.paperHeights[0]! + (extra * plan.scale) / PDF_DPI;
        if (paperHeight > MAX_PAPER_INCHES) return undefined;
        const { pdf, pageCount } = await print(paperHeight);
        if (pageCount === 1) return { pdf, pageCount, paperHeight };
        if (extra === LINE_OR_TWO_PX && !await pdfFirstPageHasMarks((await print(paperHeight, "2-")).pdf)) return undefined;
      }
      return undefined;
    };

    if (!shortened) {
      let first = true;
      for (const paperHeight of plan.paperHeights) {
        let { pdf, pageCount } = await print(paperHeight);
        if (pageCount > plan.estimatedPageCount && first && await pinViewportSizes()) {
          ({ pdf, pageCount } = await print(paperHeight));
        }
        first = false;
        if (isAcceptablePageCount(plan, pageCount)) return await done(pdf, pageCount, false, paperHeight);
      }
      const longer = await printLonger();
      if (longer) return await done(longer.pdf, longer.pageCount, false, longer.paperHeight);
    }
    // Single page: the whole captured range is on the first page. Whatever the
    // printed layout adds below it (growth with the height of the paper, or the
    // blank tail left out of the range) is not exported.
    if (plan.mode === "single-page") {
      const { pdf, pageCount } = await print(plan.paperHeights[0]!, "1");
      if (pageCount === 1) return await done(pdf, pageCount, true, plan.paperHeights[0]!, "1");
    }
    throw userError("errorUnverifiedPageCount");
  } finally {
    try {
      await session.send("Emulation.setEmulatedMedia", { media: "" });
    } catch {
      // Detach still runs if the tab closed or emulation restoration failed.
    }
    await session.detach();
  }
}
