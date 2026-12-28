import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const result = await build({
  entryPoints: ["src/popup/links.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  write: false
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`;
const links = await import(moduleUrl);

assert.equal(links.WEBSITE_URL, "https://miengieh.com/");
assert.equal(links.SUPPORT_URL, "https://buy.stripe.com/00wdRbedhaXG55x2I7gYU00");
assert.equal(links.GITHUB_URL, "https://github.com/zhu-mingjie/save-web-as-pdf");
assert.equal(links.CHROME_WEB_STORE_REVIEW_URL, "https://chromewebstore.google.com/detail/neaeibjfjpefgmibldnnalpnlhmbmamp/reviews/my-review");
assert.equal(links.safeExternalUrl(links.CHROME_WEB_STORE_REVIEW_URL), links.CHROME_WEB_STORE_REVIEW_URL);
assert.equal(links.safeExternalUrl(""), null);
assert.equal(links.safeExternalUrl("javascript:alert(1)"), null);
assert.equal(links.safeExternalUrl("http://example.com/review"), null);
assert.equal(links.safeExternalUrl("https://chromewebstore.google.com/detail/example/reviews"), "https://chromewebstore.google.com/detail/example/reviews");

const html = await readFile("src/popup/popup.html", "utf8");
const css = await readFile("src/popup/popup.css", "utf8");
const websiteIndex = html.indexOf('id="website-link"');
const supportIndex = html.indexOf('id="support-link"');
const reviewIndex = html.indexOf('id="review-link"');
const githubIndex = html.indexOf('id="github-link"');
assert.ok(websiteIndex >= 0 && websiteIndex < supportIndex && supportIndex < reviewIndex && reviewIndex < githubIndex);
assert.match(html, /id="review-link"[^>]*aria-disabled="true"[^>]*tabindex="0"/);
assert.doesNotMatch(html.match(/<a id="review-link"[^>]*>/)?.[0] ?? "", /\shref=/);
assert.match(html, /src="\.\.\/icons\/popup-brand\.svg"/);
assert.match(html, /class="brand-icon"[^>]*width="22"[^>]*height="22"/);
assert.match(html, /src="\.\.\/icons\/globe\.svg"[^>]*width="14"[^>]*height="14"/);
assert.match(html, /src="\.\.\/icons\/globe\.svg"/);

for (const asset of ["icons/popup-brand.svg", "icons/globe.svg"]) {
  assert.match(await readFile(asset, "utf8"), /<svg\b/);
}

// The toolbar gets its own white-backed artwork. Store and management icons stay separate.
const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
for (const size of [16, 32, 48, 128]) {
  const toolbar = manifest.action.default_icon[size];
  assert.equal(manifest.icons[size], `icons/icon-${size}.png`);
  assert.ok(!Object.values(manifest.icons).includes(toolbar), `Shared toolbar icon: ${toolbar}`);
  const png = await readFile(toolbar);
  assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16), size, toolbar);
  assert.equal(png.readUInt32BE(20), size, toolbar);
  assert.equal(png[25], 6, `${toolbar} must be an RGBA PNG`);
}

assert.match(css, /html, body\s*\{[^}]*width:\s*320px;[^}]*min-width:\s*320px;/s);
assert.match(css, /:root\s*\{[^}]*--surface-muted:\s*#f9f9f9;/s);
assert.match(css, /\.brand-header\s*\{[^}]*min-height:\s*48px;[^}]*padding:\s*10px 16px;/s);
assert.match(css, /h1\s*\{[^}]*font-size:\s*15px;[^}]*font-weight:\s*400;/s);
assert.match(css, /main\s*\{[^}]*padding:\s*15px 16px 0;/s);
assert.match(css, /button\s*\{[^}]*min-height:\s*40px;[^}]*font-size:\s*13px;/s);
assert.match(css, /\[hidden\],\s*#status\[hidden\]\s*\{\s*display:\s*none\s*!important;/s);
assert.match(css, /#status\s*\{[^}]*max-height:\s*120px;[^}]*overflow-y:\s*auto;/s);
assert.match(css, /footer\s*\{[^}]*flex-wrap:\s*wrap;[^}]*justify-content:\s*center;[^}]*gap:\s*6px;[^}]*padding:\s*11px 8px;[^}]*font-size:\s*11px;/s);
assert.match(css, /\.website-link\s*\{[^}]*min-width:\s*24px;[^}]*min-height:\s*24px;/s);
assert.match(css, /\.footer-link\s*\{[^}]*min-height:\s*24px;/s);
assert.doesNotMatch(css, /(?:html|body|main)\s*\{[^}]*(?:^|[;\s])(?:height|min-height)\s*:/ms);

// Status and error text needs a contrast of at least 4.5:1 in both color schemes.
const [lightRules, darkRules] = css.split("@media (prefers-color-scheme: dark)");
const luminance = (hex) => {
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
for (const [scheme, rules] of Object.entries({ light: lightRules, dark: darkRules })) {
  const color = (name) => rules.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
  for (const name of ["error", "text-muted"]) {
    assert.ok(color(name), `${scheme}: --${name} must be set`);
    const [dark, light] = [luminance(color(name)), luminance(color("surface"))].sort((a, b) => a - b);
    assert.ok((light + 0.05) / (dark + 0.05) >= 4.5, `${scheme}: --${name} is hard to read`);
  }
}

console.log("Popup UI/link tests: OK");
