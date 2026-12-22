const FRAMES = "iframe, embed, object";

export class ElementSelector {
  private current: HTMLElement | null = null;
  // Frames keep pointer events to themselves, so they let them through while
  // elements are being selected.
  private readonly frameStyle = document.createElement("style");

  constructor(
    private readonly overlay: HTMLElement,
    private readonly extensionHost: HTMLElement,
    private readonly onSelect: (element: HTMLElement) => void
  ) {}

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.composedPath().includes(this.extensionHost)) {
      this.clear();
      return;
    }
    const target = this.frameAt(event.clientX, event.clientY) ??
      event.composedPath().find((node): node is HTMLElement => node instanceof HTMLElement);
    if (!target || target === document.body || target === document.documentElement) {
      this.clear();
      return;
    }
    this.current = target;
    this.updateOverlay(target);
  };

  private frameAt(x: number, y: number): HTMLElement | null {
    const covered = Array.from(document.querySelectorAll(FRAMES)).some((frame) => {
      const rect = frame.getBoundingClientRect();
      return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
    });
    if (!covered || !this.frameStyle.sheet) return null;
    this.frameStyle.sheet.disabled = true;
    const top = document.elementFromPoint(x, y);
    this.frameStyle.sheet.disabled = false;
    return top instanceof HTMLElement && top.matches(FRAMES) ? top : null;
  }

  private readonly onScroll = (): void => {
    if (this.current?.isConnected) this.updateOverlay(this.current);
    else this.clear();
  };

  private readonly onClick = (event: MouseEvent): void => {
    if (!this.current || event.composedPath().includes(this.extensionHost)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const selected = this.current;
    this.clear();
    this.onSelect(selected);
  };

  start(): void {
    this.frameStyle.textContent = `${FRAMES} { pointer-events: none !important; }`;
    (document.head ?? document.documentElement).append(this.frameStyle);
    document.addEventListener("pointermove", this.onPointerMove, true);
    document.addEventListener("click", this.onClick, true);
    window.addEventListener("scroll", this.onScroll, true);
    window.addEventListener("resize", this.onScroll, true);
  }

  stop(): void {
    document.removeEventListener("pointermove", this.onPointerMove, true);
    document.removeEventListener("click", this.onClick, true);
    window.removeEventListener("scroll", this.onScroll, true);
    window.removeEventListener("resize", this.onScroll, true);
    this.frameStyle.remove();
    this.clear();
  }

  clear(): void {
    this.current = null;
    this.overlay.hidden = true;
  }

  private updateOverlay(element: HTMLElement): void {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      this.clear();
      return;
    }
    Object.assign(this.overlay.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`
    });
    this.overlay.hidden = false;
  }
}
