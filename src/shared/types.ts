export interface SourcePageMetadata {
  title: string;
  url: string;
  filename: string;
}

export interface PdfRecord {
  id: string;
  blob: Blob;
  metadata: SourcePageMetadata;
  createdAt: number;
  // false when every page already ends at the captured range; absent in
  // records written by older versions, which are optimized as before.
  optimizeLastPage?: boolean;
  printDiagnostics?: Record<string, unknown>;
}

export interface ExportSession {
  operationId: string;
  status: "running" | "canceling";
  startedAt: number;
}

export interface PageMetrics {
  width: number;
  height: number;
}

export type CaptureMode = "full-page" | "zhihu-answer" | "loaded-snapshot";

export type PreparationStopReason =
  | "target-bottom"
  | "loaded-boundary"
  | "height-limit"
  | "no-new-content"
  | "capture-limit";

export interface FeedDiagnostics {
  containers: number;
  virtualizedContainers: number;
  capturedItems: number;
  lostItems: number;
  assembledItems: number;
}

export interface PreparationDiagnostics {
  captureMode: CaptureMode;
  stopReason: PreparationStopReason;
  viewport: PageMetrics;
  initial: PageMetrics;
  prepared: PageMetrics;
  stableSamples: number;
  observedGrowth: number;
  viewportRulesFrozen: number;
  forcedPageBreaksNeutralized: number;
  inaccessibleStyleSheets: number;
  hiddenBranches: number;
  resourceWaitTimedOut: boolean;
  scrollSteps?: number;
  horizontalOverflowClipped?: boolean;
  // Elements kept visible that the page hides again when scrolled back.
  revealed?: number;
  // Set when the page scrolls in a pane: whether the pane could be unfolded.
  paneExpanded?: boolean;
  contentBottom?: number;
  // Where content ends that is not as tall as the page.
  innerBottom?: number;
  exportHeight?: number;
  feed?: FeedDiagnostics;
}

export interface PrepareResult {
  width: number;
  height: number;
  // Height of the captured range: the document height, or less when a long
  // blank tail follows the last painted content.
  exportHeight?: number;
  title: string;
  url: string;
  captureMode: CaptureMode;
  // Whether the page sees a computer that is set to dark colors, and whether
  // the browser draws the page itself in dark ones.
  prefersDark: boolean;
  isDark: boolean;
  diagnostics: PreparationDiagnostics;
}

export type ExportMode = "full" | "edit";
