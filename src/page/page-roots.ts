// The document and every shadow root reachable from it. Extension content
// scripts may also open closed roots through chrome.dom.
export type PageRoot = Document | ShadowRoot;

export function shadowRootOf(element: Element): ShadowRoot | null {
  if (element.shadowRoot) return element.shadowRoot;
  // Asking for a closed root is slow, so only custom elements are asked: other
  // elements rarely have one.
  if (!element.tagName.includes("-") || !(element instanceof HTMLElement)) return null;
  if (typeof chrome === "undefined" || !chrome.dom) return null;
  try {
    return chrome.dom.openOrClosedShadowRoot(element) as ShadowRoot | null;
  } catch {
    return null;
  }
}

export function pageRoots(): PageRoot[] {
  const roots: PageRoot[] = [document];
  for (let index = 0; index < roots.length; index += 1) {
    for (const element of roots[index]!.querySelectorAll<HTMLElement>("*")) {
      const root = shadowRootOf(element);
      if (root && !element.dataset.swpExtensionRoot) roots.push(root);
    }
  }
  return roots;
}
