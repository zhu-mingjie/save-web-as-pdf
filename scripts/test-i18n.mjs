import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

const root = process.cwd();
const localeRoot = path.join(root, "_locales");
const bundled = await build({ entryPoints: ["src/shared/locales.ts"], bundle: true, format: "esm", platform: "neutral", write: false });
const locales = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const expectedLocales = Object.keys(locales.LOCALES).sort();
assert.equal(expectedLocales.length, 52, "52 interface locales");
const actualLocales = (await readdir(localeRoot, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
assert.deepEqual(actualLocales, expectedLocales);

const catalogs = new Map();
for (const locale of expectedLocales) {
  const filename = path.join(localeRoot, locale, "messages.json");
  const catalog = JSON.parse(await readFile(filename, "utf8"));
  catalogs.set(locale, catalog);
}

const english = catalogs.get("en");
const brand = "Save Web as PDF";
assert.equal(english.storeName.message, brand);
assert.equal(catalogs.get("zh_CN").storeName.message, "网页保存为 PDF");
const englishKeys = Object.keys(english).sort();
assert.ok(englishKeys.length > 0);

function placeholderTokens(message) {
  return [...message.matchAll(/\$([A-Z][A-Z0-9_]*)\$/g)].map((match) => match[1].toLowerCase()).sort();
}

for (const [locale, catalog] of catalogs) {
  assert.deepEqual(Object.keys(catalog).sort(), englishKeys, `${locale} message keys`);
  for (const key of englishKeys) {
    const entry = catalog[key];
    assert.equal(typeof entry?.message, "string", `${locale}.${key} message`);
    assert.ok(entry.message.trim(), `${locale}.${key} is empty`);
    assert.deepEqual(placeholderTokens(entry.message), placeholderTokens(english[key].message), `${locale}.${key} placeholders`);
    assert.deepEqual(
      Object.keys(entry.placeholders ?? {}).sort(),
      Object.keys(english[key].placeholders ?? {}).sort(),
      `${locale}.${key} placeholder definitions`
    );
  }
  const name = catalog.storeName.message;
  assert.ok(name.length <= 75 && name === name.trim(), `${locale}.storeName length or whitespace`);
  assert.doesNotMatch(name, /[<>\r\n]/, `${locale}.storeName must be plain text`);
  assert.match(name, /PDF/, `${locale}.storeName`);
  if (locale !== "en") assert.notEqual(name, brand, `${locale}.storeName must be localized`);
  assert.equal(catalog.extensionName.message, brand, `${locale} interface brand`);
  for (const key of ["previewTitle", "openWebsite"]) {
    assert.ok(catalog[key].message.includes(brand), `${locale}.${key} must keep the brand`);
  }
  // Chrome and the Chrome Web Store accept at most 132 characters for the manifest description.
  const description = catalog.extensionDescription.message;
  assert.ok([...description].length <= 132, `${locale}.extensionDescription is ${[...description].length} characters; the limit is 132`);
  assert.doesNotMatch(description, /<[^>]+>/, `${locale}.extensionDescription must be plain text`);
}

// Every source file counts, also keys chosen by a condition or kept in a table.
const sources = (await readdir(path.join(root, "src"), { recursive: true })).filter((name) => /\.(?:ts|html)$/.test(name));
const sourceText = (await Promise.all(sources.map((name) => readFile(path.join(root, "src", name), "utf8")))).join("\n");
const referencedKeys = new Set();
for (const match of sourceText.matchAll(/(?:\bt|userError)\(([^()]*)/g)) {
  for (const key of match[1].matchAll(/["']([a-z][A-Za-z0-9]+)["']/g)) referencedKeys.add(key[1]);
}
for (const match of sourceText.matchAll(/data-i18n(?:-(?:title|aria-label))?=["']([A-Za-z0-9_]+)["']/g)) referencedKeys.add(match[1]);
for (const key of referencedKeys) assert.ok(english[key], `Missing English message: ${key}`);
const manifestText = await readFile(path.join(root, "manifest.json"), "utf8");
for (const key of englishKeys) {
  assert.ok(new RegExp(`["']${key}["']`).test(sourceText) || manifestText.includes(`__MSG_${key}__`), `Unused message: ${key}`);
}

const manifest = JSON.parse(manifestText);
assert.equal(manifest.default_locale, "en");
assert.equal(manifest.name, "__MSG_storeName__");
assert.equal(manifest.description, "__MSG_extensionDescription__");
assert.equal(manifest.action.default_title, "__MSG_extensionName__");
assert.doesNotMatch(sourceText, /["']storeName["']/, "The localized manifest name is not a UI label");
for (const value of [manifest.name, manifest.description, manifest.action.default_title]) {
  const match = /^__MSG_([A-Za-z0-9_]+)__$/.exec(value);
  assert.ok(match, `Manifest value is not localized: ${value}`);
  assert.ok(english[match[1]], `Missing manifest message: ${match[1]}`);
}

// Chrome-language matching: full tag, then base language, then English.
const cases = {
  "en": "en", "en-US": "en", "en-GB": "en", "en-AU": "en", "EN_in": "en",
  "es": "es", "es-ES": "es", "es-MX": "es", "es-419": "es_419", "es_419": "es_419",
  "pt-BR": "pt_BR", "pt-PT": "pt_PT", "pt": "pt_BR",
  "zh-CN": "zh_CN", "zh-SG": "zh_CN", "zh-Hans-CN": "zh_CN", "zh": "zh_CN",
  "zh-TW": "zh_TW", "zh-HK": "zh_TW", "zh-MO": "zh_TW", "zh-Hant": "zh_TW", "zh-Hant-HK": "zh_TW",
  "de-AT": "de", "fr-CA": "fr", "it-CH": "it", "ja-JP": "ja", "ko-KR": "ko",
  "ru-RU": "ru", "uk": "uk", "ar-EG": "ar", "he-IL": "he", "iw": "he", "fa-IR": "fa",
  "nb": "no", "nn": "no", "no": "no", "fil": "fil", "tl": "fil", "in": "id", "id-ID": "id",
  "sr-Latn-RS": "sr", "sw-KE": "sw", "am-ET": "am", "ml-IN": "ml", "ca-ES-valencia": "ca",
  "ur": "en", "xx": "en", "": "en", "und": "en"
};
for (const [language, locale] of Object.entries(cases)) {
  assert.equal(locales.resolveLocale(language), locale, `resolveLocale(${JSON.stringify(language)})`);
}
assert.equal(locales.resolveLocale(undefined), "en");
for (const locale of expectedLocales) {
  assert.equal(locales.resolveLocale(locales.localeTag(locale)), locale, `${locale} matches its own tag`);
  assert.equal(locales.localeDirection(locale), ["ar", "he", "fa"].includes(locale) ? "rtl" : "ltr", `${locale} direction`);
}

for (const filename of ["README.md", "PRIVACY.md"]) {
  const content = await readFile(path.join(root, filename), "utf8");
  assert.match(content, /support@miengieh\.com/);
}

const popupCss = await readFile(path.join(root, "src/popup/popup.css"), "utf8");
assert.match(popupCss, /html, body\s*\{[^}]*width:\s*320px;[^}]*min-width:\s*320px;/s);
assert.doesNotMatch(popupCss, /max-width:\s*100vw/);
assert.match(popupCss, /button\s*\{[^}]*white-space:\s*nowrap;[^}]*text-wrap:\s*nowrap;/s);
assert.match(popupCss, /#status\s*\{[^}]*max-height:\s*120px;[^}]*overflow-y:\s*auto;/s);

console.log(`i18n tests: OK (${expectedLocales.length} locale catalogs, ${englishKeys.length} messages)`);
