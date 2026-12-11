// Interface locales, in the order the language menu lists them. Keys are the
// `_locales` folder names Chrome uses; values are each language's own name.
export const LOCALES = {
  en: "English",
  zh_CN: "简体中文",
  zh_TW: "繁體中文",
  de: "Deutsch",
  it: "Italiano",
  es: "Español",
  es_419: "Español (Latinoamérica)",
  pt_BR: "Português (Brasil)",
  pt_PT: "Português (Portugal)",
  fr: "Français",
  ja: "日本語",
  ko: "한국어",
  ru: "Русский",
  uk: "Українська",
  ar: "العربية",
  he: "עברית",
  hi: "हिन्दी",
  bn: "বাংলা",
  id: "Bahasa Indonesia",
  ms: "Bahasa Melayu",
  vi: "Tiếng Việt",
  th: "ไทย",
  tr: "Türkçe",
  pl: "Polski",
  nl: "Nederlands",
  sv: "Svenska",
  da: "Dansk",
  no: "Norsk",
  fi: "Suomi",
  el: "Ελληνικά",
  cs: "Čeština",
  hu: "Magyar",
  ro: "Română",
  bg: "Български",
  hr: "Hrvatski",
  sr: "Српски",
  sk: "Slovenčina",
  sl: "Slovenščina",
  et: "Eesti",
  lv: "Latviešu",
  lt: "Lietuvių",
  ca: "Català",
  fil: "Filipino",
  sw: "Kiswahili",
  fa: "فارسی",
  am: "አማርኛ",
  mr: "मराठी",
  gu: "ગુજરાતી",
  ta: "தமிழ்",
  te: "తెలుగు",
  kn: "ಕನ್ನಡ",
  ml: "മലയാളം"
} as const;

export type LocaleCode = keyof typeof LOCALES;

const RIGHT_TO_LEFT = new Set<LocaleCode>(["ar", "he", "fa"]);

// Lower-case BCP 47 tag of every locale, for exact matching.
const BY_TAG = new Map<string, LocaleCode>(
  (Object.keys(LOCALES) as LocaleCode[]).map((code) => [code.replace(/_/g, "-").toLowerCase(), code])
);

// Language subtags Chrome or the OS may report for a locale under another code,
// and base languages whose catalogs are regional.
const BASE_ALIASES: Record<string, LocaleCode> = {
  nb: "no",
  nn: "no",
  iw: "he",
  tl: "fil",
  in: "id",
  pt: "pt_BR",
  zh: "zh_CN"
};

const TRADITIONAL_CHINESE_SUBTAGS = new Set(["hant", "tw", "hk", "mo"]);

export function isLocale(value: unknown): value is LocaleCode {
  return typeof value === "string" && Object.hasOwn(LOCALES, value);
}

// Matches a browser language tag to an interface locale: the full tag first,
// then the base language, otherwise English. Every English variant is "en";
// Latin American Spanish ("es-419") keeps its own catalog.
export function resolveLocale(tag: string | null | undefined): LocaleCode {
  const subtags = (tag ?? "").trim().replace(/_/g, "-").toLowerCase().split("-").filter(Boolean);
  const language = subtags[0];
  if (!language || language === "en") return "en";
  const exact = BY_TAG.get(subtags.join("-"));
  if (exact) return exact;
  if (language === "zh") {
    return subtags.slice(1).some((subtag) => TRADITIONAL_CHINESE_SUBTAGS.has(subtag)) ? "zh_TW" : "zh_CN";
  }
  return BY_TAG.get(language) ?? BASE_ALIASES[language] ?? "en";
}

export function localeDirection(locale: LocaleCode): "rtl" | "ltr" {
  return RIGHT_TO_LEFT.has(locale) ? "rtl" : "ltr";
}

export function localeTag(locale: LocaleCode): string {
  return locale.replace(/_/g, "-");
}
