export interface DocumentColors {
  // Whether the document sees a computer that is set to dark colors.
  prefersDark: boolean;
  // Whether the browser draws an element in its own dark colors, and whether that
  // is left to the setting of the computer.
  isDark: (element: Element) => boolean;
  isAutomatic: (element: Element) => boolean;
  // The style that holds the background of the document: the root's or, if that
  // has none, the body's.
  background?: CSSStyleDeclaration;
  // The color behind everything.
  canvas: [red: number, green: number, blue: number];
}

// Describes the document it runs in. Keep this function self-contained: the
// background also runs it in the frames of the page.
export function documentColors(): DocumentColors {
  const root = document.documentElement;
  const prefersDark = matchMedia("(prefers-color-scheme: dark)").matches;
  const pageSchemes = document.querySelector<HTMLMetaElement>('meta[name="color-scheme" i]')?.content ?? "";
  const schemesOf = (element: Element) => {
    const own = getComputedStyle(element).colorScheme;
    return (own === "normal" ? pageSchemes : own).toLowerCase().split(/[\s,]+/);
  };
  const isAutomatic = (element: Element) => {
    const schemes = schemesOf(element);
    return schemes.includes("dark") && schemes.includes("light");
  };
  const isDark = (element: Element) => (isAutomatic(element) ? prefersDark : schemesOf(element).includes("dark"));
  const background = [root, document.body].filter(Boolean).map((element) => getComputedStyle(element))
    .find((style) => style.backgroundImage !== "none" || !/^transparent$|^rgba\(.+, 0\)$|\/ 0\)$/.test(style.backgroundColor));
  // The background can let the browser's own canvas through.
  const canvas: DocumentColors["canvas"] = isDark(root) ? [18, 18, 18] : [255, 255, 255];
  const context = background && new OffscreenCanvas(1, 1).getContext("2d");
  if (context) {
    for (const color of [`rgb(${canvas})`, background.backgroundColor]) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    }
    context.getImageData(0, 0, 1, 1).data.slice(0, 3).forEach((value, index) => { canvas[index] = value; });
  }
  return { prefersDark, isDark, isAutomatic, background, canvas };
}
