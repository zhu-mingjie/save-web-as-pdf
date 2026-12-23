import type { PrepareResult, SourcePageMetadata } from "./types";
import type { ExportDecorations } from "./settings";
import type { LocaleCode } from "./locales";

export type RuntimeRequest =
  | { type: "START_EXPORT"; tabId: number; metadata: SourcePageMetadata }
  | { type: "START_EDITOR"; tabId: number; metadata: SourcePageMetadata }
  | { type: "EDIT_SAVE_REQUEST"; metadata: SourcePageMetadata }
  | { type: "CANCEL_EXPORT"; tabId?: number }
  | { type: "EXPORT_STATUS"; tabId: number }
  | { type: "TAKE_OUT_FOREIGN_FRAMES" }
  | { type: "PREPARE_PAGE"; decorations?: ExportDecorations }
  | { type: "CANCEL_PAGE_PREPARATION" }
  | { type: "CLEANUP_PAGE" }
  | { type: "PIN_VIEWPORT_SIZES" }
  | { type: "HORIZONTAL_OVERFLOW"; action: "describe" | "step1" | "step2" | "undo" }
  | { type: "EDITOR_START"; metadata: SourcePageMetadata }
  | { type: "EDITOR_HIDE_FOR_EXPORT" }
  | { type: "EDITOR_FINISH" }
  | { type: "GET_CATALOG"; locale: LocaleCode };

export interface SuccessResponse<T = undefined> {
  ok: true;
  data?: T;
}

export interface ErrorResponse {
  ok: false;
  error: string;
}

export type MessageResponse<T = undefined> = SuccessResponse<T> | ErrorResponse;
// What a newly opened popup needs to know about its tab.
export interface ExportStatus {
  running: boolean;
  canceling: boolean;
  // A failure nobody has seen yet, because the popup was closed.
  error?: string;
}
export type PrepareResponse = MessageResponse<PrepareResult>;
