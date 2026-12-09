export const WEBSITE_URL = "https://miengieh.com/";
export const SUPPORT_URL = "https://buy.stripe.com/00wdRbedhaXG55x2I7gYU00";
export const GITHUB_URL = "https://github.com/zhu-mingjie/save-web-as-pdf";

// The published listing's "write a review" page.
export const CHROME_WEB_STORE_REVIEW_URL = "https://chromewebstore.google.com/detail/neaeibjfjpefgmibldnnalpnlhmbmamp/reviews/my-review";

export function safeExternalUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}
