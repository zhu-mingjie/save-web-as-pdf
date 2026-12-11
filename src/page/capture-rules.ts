import type { CaptureMode } from "../shared/types";

// Units that follow the viewport height, which printing replaces with the
// paper height (vmin/vmax pick whichever side is smaller or larger).
const VIEWPORT_UNIT_PATTERN = /(?:^|[^a-z])[-+]?(?:\d*\.)?\d+(?:dvh|svh|lvh|vh|dvmin|svmin|lvmin|vmin|dvmax|svmax|lvmax|vmax)\b/i;
const ZHIHU_ANSWER_URL = /^https:\/\/(?:www\.)?zhihu\.com\/question\/\d+\/answer\/(\d+)(?:[/?#]|$)/i;

export function hasViewportUnitToken(value: string): boolean {
  return VIEWPORT_UNIT_PATTERN.test(value);
}

export function extractZhihuAnswerId(url: string): string | undefined {
  return url.match(ZHIHU_ANSWER_URL)?.[1];
}

export function defaultCaptureMode(url: string): CaptureMode {
  if (extractZhihuAnswerId(url)) return "zhihu-answer";
  try {
    return /^(?:www\.)?zhihu\.com$/i.test(new URL(url).hostname) ? "loaded-snapshot" : "full-page";
  } catch {
    return "full-page";
  }
}
