interface Removal {
  element: HTMLElement;
  display: string;
  priority: string;
}

export class RemovalHistory {
  private undoStack: Removal[] = [];
  private redoStack: HTMLElement[] = [];

  remove(element: HTMLElement): void {
    if (this.undoStack.some((removal) => removal.element === element)) return;
    this.hide(element);
    this.redoStack = [];
  }

  undo(): void {
    const removal = this.undoStack.pop();
    if (!removal) return;
    this.show(removal);
    this.redoStack.push(removal.element);
  }

  redo(): void {
    const element = this.redoStack.pop();
    if (element) this.hide(element);
  }

  restoreAll(): void {
    for (const removal of this.undoStack.reverse()) this.show(removal);
    this.undoStack = [];
    this.redoStack = [];
  }

  // An inline !important declaration also works inside shadow trees and wins
  // over the page's own !important rules.
  private hide(element: HTMLElement): void {
    this.undoStack.push({
      element,
      display: element.style.getPropertyValue("display"),
      priority: element.style.getPropertyPriority("display")
    });
    element.style.setProperty("display", "none", "important");
  }

  private show({ element, display, priority }: Removal): void {
    if (display) element.style.setProperty("display", display, priority);
    else element.style.removeProperty("display");
    if (element.getAttribute("style") === "") element.removeAttribute("style");
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get count(): number {
    return this.undoStack.length;
  }
}
