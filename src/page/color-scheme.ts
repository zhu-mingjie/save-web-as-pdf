// Chrome prints every page as on a computer that is set to light colors. The
// background keeps the page's own rules for dark ones in force. Colors that the
// page leaves to the browser (the canvas, plain text, form fields, light-dark())
// are kept here.
import { documentColors } from "../shared/color-scheme";
import { pageRoots } from "./page-roots";
import type { PagePreparationState } from "./page-state";
import { applyTemporaryStyle, imagesInRoots } from "./preparation-support";

const PIXEL_IMAGE = /^data:image\/(?!svg)|\.(?:avif|bmp|gif|ico|jpe?g|png|webp)(?:[?#]|$)/i;

export function keepDarkColors(state: PagePreparationState): void {
  const { prefersDark, isAutomatic } = documentColors();
  if (!prefersDark) return;
  const keep = (elements: HTMLElement[]) => {
    for (const element of elements) applyTemporaryStyle(state, element, "color-scheme", "dark");
  };
  // An element without a value of its own takes over the one around it, so only
  // the outermost elements are changed, and those that still follow the computer.
  const roots = pageRoots();
  keep([document.documentElement].filter(isAutomatic));
  const others = roots.flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>("*")))
    .filter((element) => element instanceof HTMLElement && isAutomatic(element));
  const all = new Set<Element | undefined>(others);
  keep(others.filter((element) => !all.has(element.parentElement ?? (element.getRootNode() as ShadowRoot).host)));
  keep(others.filter(isAutomatic));
  // A vector image can have rules of its own. It follows its element or, if that
  // has no value, the computer.
  keep(imagesInRoots(roots).filter((image) => image.naturalWidth > 0 &&
    !PIXEL_IMAGE.test(image.currentSrc) && getComputedStyle(image).colorScheme === "normal"));
}

// Whether light text is easier to read on the page's background than dark text.
export function isCanvasDark(): boolean {
  const [red, green, blue] = documentColors().canvas.map((value) => (value / 255) ** 2.2);
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue! < 0.2;
}
