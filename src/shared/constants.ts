export const PDF_DPI = 96;
export const MAX_PAPER_INCHES = 200;
export const MAX_SCROLL_ITERATIONS = 2_000;
export const MAX_PAGE_HEIGHT_PX = 500_000;
export const RESOURCE_WAIT_TIMEOUT_MS = 8_000;
export const PREPARATION_TIMEOUT_MS = 20_000;
// Not spent on waiting for images and fonts: one that never finishes loading
// must leave time for freezing lengths and for the layout check.
export const FINISHING_TIME_MS = 3_000;
// Many scripts answer to scrolling with a short delay.
export const SCROLL_REACTION_MS = 150;
export const LAYOUT_STABILITY_TIMEOUT_MS = 4_000;
// A page that still changes after this time may be loading on and on.
export const LAYOUT_RESTLESS_MS = 1_200;
export const LAYOUT_STABILITY_SAMPLE_MS = 160;
export const LAYOUT_STABLE_SAMPLE_COUNT = 4;
export const LAYOUT_STABILITY_TOLERANCE_PX = 2;
export const MAX_CAPTURE_GROWTH_RATIO = 0.25;
export const MAX_CAPTURE_GROWTH_VIEWPORTS = 2;
// Feeds (pages that grow or drop items while scrolling) are captured within an
// explicit range: at most this many viewports below the start, within this
// scrolling time, and only while scrolling keeps adding content.
export const FEED_MAX_CAPTURE_VIEWPORTS = 30;
export const FEED_SCROLL_TIME_BUDGET_MS = 12_000;
// Other pages are scrolled through once so that lazy content loads. A page too
// long for this budget is still exported in full.
export const PAGE_SCROLL_TIME_BUDGET_MS = 14_000;
export const FEED_IDLE_SCROLL_STEPS = 5;
// Blank space kept below the last painted content when a longer blank tail is cut.
export const TRAILING_BLANK_KEPT_PX = 32;
// What covers more of the page's height is a background and not where content ends.
export const BACKGROUND_SHARE = 0.75;
export const PDF_DB_NAME = "save-web-as-pdf";
export const PDF_DB_VERSION = 1;
export const PDF_STORE_NAME = "pdfs";
export const PDF_RECORD_TTL_MS = 24 * 60 * 60 * 1000;
export const EXPORT_SESSION_PREFIX = "export-session:";
export const EXPORT_ERROR_PREFIX = "export-error:";
