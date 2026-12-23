import { MAX_PAPER_INCHES, PDF_DPI } from "../shared/constants";
import { FULL_SCALE_POINTS_PER_CSS_PX, pdfContentEnd, pdfDrawingScale, pdfRest } from "./pdf-content";
import { userError } from "../shared/i18n";
import type { PageMetrics, PrepareResult } from "../shared/types";
import { DebuggerSession } from "./debugger-session";
import { EmbeddedFrames, screenMedia } from "./embedded-frames";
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
  paperHeight: number;
  estimatedPageCount: number;
}

const MIN_PRINT_SCALE = 0.1;
const PAPER_WIDTH_PADDING_INCHES = 0.01;
// Chrome rounds the paper up to its own units. Multiples of this width, as most
// windows have (1280, 1440, 1536, 1920), are whole numbers of them. Without any
// padding the page's breakpoints then see the same width as on screen.
const WHOLE_WIDTH_PX = 32;
const PAPER_HEIGHT_PADDING_INCHES = 0.01;
const MAX_ROUNDING_INCHES = 0.1;
// The printed layout can need more room than the one on screen: lines and
// borders are rounded differently on a scaled display, a box gets a scroll bar, a
// line breaks elsewhere. Prints on these longer sheets show how much; what hangs
// on the window or repeats in a list is rarely the same distance apart.
const LONG_PAPER_PX = [331, 1283];
// Added to the measured length one after the other if a sheet of that length does
// not hold the content.
const MORE_PAPER_PX = [0, 20, 40, 80, 160, 320, 640];
const ROUNDING_PX = 4;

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
  const maximumContentHeight = MAX_PAPER_INCHES - MAX_ROUNDING_INCHES;
  const pageCount = Math.max(1, Math.ceil(scaledHeight / maximumContentHeight));
  const pageHeight = scaledHeight / pageCount;
  return {
    mode: pageCount === 1 ? "single-page" : "paginated",
    scale,
    paperWidth,
    paperHeight: pageHeight + PAPER_HEIGHT_PADDING_INCHES / pageCount,
    estimatedPageCount: pageCount
  };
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

interface Print {
  pdf: Uint8Array;
  pageCount: number;
  // Whether only the planned pages were kept.
  clipped: boolean;
}

interface ShrinkStep {
  step: number;
  changed: unknown;
  scale?: number;
  pages?: number;
  kept: boolean;
  overflowAfter?: unknown;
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
  const frames = new EmbeddedFrames(session, prepared);
  try {
    await session.attach();
    await session.send("Page.enable");
    await session.send("Emulation.setEmulatedMedia", screenMedia(prepared.prefersDark));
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

    const print = async (paperHeight: number, clipped = false): Promise<Print> => {
      const last = plan.estimatedPageCount;
      const pageRanges = clipped ? (last === 1 ? "1" : `1-${last}`) : undefined;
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
      return { pdf, pageCount, clipped };
    };

    // The printed layout uses the paper as its viewport. Lengths that follow the
    // viewport but could not be pinned from stylesheets make it longer than the
    // screen layout; find them with a taller viewport and pin them.
    let pinnedViewportSizes = 0;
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

    // A sheet with so much extra paper, in CSS pixels.
    const sheet = (extra: number) => plan.paperHeight + (extra * plan.scale) / PDF_DPI;
    const maximumExtra = Math.floor(((MAX_PAPER_INCHES - plan.paperHeight) * PDF_DPI) / plan.scale);

    // Where the content of the first page ends, in CSS pixels.
    const pointsPerPixel = FULL_SCALE_POINTS_PER_CSS_PX * plan.scale;
    const endsBy = async (printed: Print, start: Print): Promise<number> =>
      (await pdfContentEnd(printed.pdf, start.pdf, metrics.height * pointsPerPixel) ?? Number.NaN) / pointsPerPixel;

    // How much longer the sheet has to be: by as much as the content ends lower on
    // a long one than on screen. Answers 0 if that cannot be told, as with a
    // footer that sits at the end of any sheet.
    const measureExtra = (end: number, extra: number): number => {
      const growth = end - (prepared.diagnostics.innerBottom ?? Number.NaN) * (metrics.height / prepared.height);
      return growth > 0 && growth < extra - ROUNDING_PX ? Math.ceil(growth) + ROUNDING_PX : 0;
    };

    // Whether the pages after the planned ones can be left out. Backgrounds are
    // worth no page, but a longer sheet: Chrome moves the padding below a footer
    // as a whole, and a blank strip would take its place.
    const isSpare = async (printed: Print): Promise<boolean> => {
      const rest = await pdfRest(printed.pdf, plan.estimatedPageCount);
      return rest === "nothing" || (rest === "boxes" && (shortened || plan.mode === "paginated"));
    };

    // Finds the sheet that holds the captured range, given a print on the first
    // one. Chrome moves to the next page as a whole what does not fit: a line, a
    // picture, even a floating column. The sheet may be cut where nothing but
    // blank paper is left over.
    const fitOnePage = async (start: Print): Promise<Print> => {
      if (plan.mode === "paginated") {
        // Moving content across page breaks can take a page more. One that only
        // repeats what is fixed to the window or ends a background is left out.
        const isLonger = start.pageCount > plan.estimatedPageCount;
        return isLonger && await isSpare(start) ? print(plan.paperHeight, true) : start;
      }
      const holdsAll = async (printed: Print) => printed.pageCount === 1 || await isSpare(printed);
      const finish = async (printed: Print, extra: number) => (printed.pageCount === 1 ? printed : print(sheet(extra), true));
      const attempt = async (extra: number) => {
        const printed = await print(sheet(extra));
        return await holdsAll(printed) ? finish(printed, extra) : undefined;
      };
      if (await holdsAll(start)) return finish(start, 0);
      for (const extra of new Set(LONG_PAPER_PX.map((length) => Math.min(length, maximumExtra)))) {
        if (extra <= 0) break;
        const long = await print(sheet(extra));
        if (!await holdsAll(long)) continue;
        const tryFrom = async (shortest: number, limit: number) => {
          for (const length of MORE_PAPER_PX.map((more) => shortest + more)) {
            const found = length > 0 && length < limit ? await attempt(length) : undefined;
            if (found) return found;
          }
          return undefined;
        };
        const end = await endsBy(long, start);
        const needed = measureExtra(end, extra);
        const found = await tryFrom(needed, extra) ?? await finish(long, extra);
        // Something that sits at the end of any sheet says nothing about its
        // length. It gives itself away by moving up on the shorter one.
        const isMisled = needed > MORE_PAPER_PX[1]! && await endsBy(found, start) < end - (extra - needed) / 2;
        return isMisled ? await tryFrom(0, needed) ?? found : found;
      }
      // Something grows with the sheet. Rather a page more than a part of the
      // content, but shapes alone are not worth one.
      return shortened || await pdfRest(start.pdf) !== "content" ? print(sheet(0), true) : start;
    };

    // Chrome scales the whole page down (up to 1.5 times) when the printed
    // layout reaches past the paper width, leaving the lower part of the sheet
    // blank. Check the drawing scale; if it shrank, neutralize horizontal
    // overflow step by step, print again and keep the first full-scale result.
    const shrink: { measured?: number; overflow?: unknown; overflowAtPaperSize?: unknown; steps: ShrinkStep[] } = { steps: [] };
    const isFullScale = (scale: number | undefined) =>
      scale === undefined || scale >= pointsPerPixel * 0.99;
    const tryAgain = async (attempt: ShrinkStep): Promise<Print | undefined> => {
      shrink.steps.push(attempt);
      const retry = await print(plan.paperHeight);
      attempt.scale = await pdfDrawingScale(retry.pdf);
      attempt.pages = retry.pageCount;
      attempt.kept = attempt.scale !== undefined && isFullScale(attempt.scale);
      return attempt.kept ? fitOnePage(retry) : undefined;
    };
    const restoreFullScale = async (printed: Print): Promise<Print> => {
      shrink.measured = await pdfDrawingScale(printed.pdf);
      if (isFullScale(shrink.measured) || !hooks) return printed;
      // First pin lengths that follow the viewport (a width or position in
      // viewport-height units from a stylesheet that cannot be read).
      if (await pinViewportSizes().catch(() => false)) {
        const accepted = await tryAgain({ step: 0, changed: pinnedViewportSizes, kept: false });
        if (accepted) return accepted;
      }
      if (!hooks.horizontalOverflow) return printed;
      shrink.overflow = await hooks.horizontalOverflow("describe").catch((error) => String(error));
      // Also describe it with a viewport as tall as the paper, the size the
      // printed layout uses, to reveal what only grows there.
      const viewport = prepared.diagnostics.viewport;
      try {
        await session.send("Emulation.setDeviceMetricsOverride", {
          width: Math.round(viewport.width * zoom), height: Math.min(100_000, Math.round(plan.paperHeight * PDF_DPI * zoom)), deviceScaleFactor: 0, mobile: false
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
        const overflowAfter = await hooks.horizontalOverflow("describe").catch((error) => String(error));
        try {
          await validatePreparedMetrics(tabId, metrics, prepared);
        } catch {
          shrink.steps.push({ step, changed, kept: false, overflowAfter });
          break;
        }
        const accepted = await tryAgain({ step, changed, kept: false, overflowAfter });
        if (accepted) return accepted;
      }
      await hooks.horizontalOverflow("undo");
      return printed;
    };

    await frames.prepare();
    let first = await print(plan.paperHeight);
    const needsRoom = shortened ? await pdfRest(first.pdf) === "content" : first.pageCount > plan.estimatedPageCount;
    if (needsRoom && await pinViewportSizes()) first = await print(plan.paperHeight);
    const { pdf, pageCount, clipped } = await restoreFullScale(await fitOnePage(first));
    if (pageCount < plan.estimatedPageCount) throw userError("errorUnverifiedPageCount");
    // Preparation figures travel with the PDF so the preview's console shows
    // the whole export in one record.
    const diagnostics = {
      plan, metrics, viewports, exportRatio, shortened, clipped, pinnedViewportSizes, shrink, attempts,
      prefersDark: prepared.prefersDark, preparedFrames: frames.count,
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
  } finally {
    await frames.restore();
    try {
      await session.send("Emulation.setEmulatedMedia", { media: "" });
    } catch {
      // Detach still runs if the tab closed or emulation restoration failed.
    }
    await session.detach();
  }
}
