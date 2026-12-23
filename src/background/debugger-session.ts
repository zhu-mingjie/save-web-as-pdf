export class DebuggerSession {
  readonly target: chrome.debugger.Debuggee;
  // Whether the user ended the session in Chrome's debugging bar, which has a
  // Cancel button of its own.
  canceled = false;
  // Whether the session ended before its time. Chrome does that if the tab is
  // closed or if another extension puts a frame of its own into the page.
  lost = false;
  private attached = false;

  constructor(tabId: number, private readonly onCanceled?: () => void) {
    this.target = { tabId };
  }

  async attach(): Promise<void> {
    if (this.attached) return;
    // Chrome can end a session as soon as it has begun.
    this.attached = true;
    this.lost = false;
    chrome.debugger.onDetach.addListener(this.onDetach);
    try {
      await chrome.debugger.attach(this.target, "1.3");
    } catch (error) {
      this.attached = false;
      chrome.debugger.onDetach.removeListener(this.onDetach);
      throw error;
    }
  }

  private readonly onDetach = (source: chrome.debugger.Debuggee, reason: string): void => {
    if (source.tabId !== this.target.tabId) return;
    this.attached = false;
    this.lost = true;
    if (reason !== "canceled_by_user") return;
    this.canceled = true;
    this.onCanceled?.();
  };

  // A frame that runs in a process of its own has a session inside this one.
  async send<T>(method: string, params?: object, sessionId?: string): Promise<T> {
    if (!this.attached) throw new Error("The debugger is not attached.");
    const target = sessionId === undefined ? this.target : { ...this.target, sessionId };
    try {
      return (await chrome.debugger.sendCommand(target, method, params)) as T;
    } catch (error) {
      // The answer can come before the notice.
      if (/Detached while|Debugger is not attached/i.test(String(error))) this.lost = true;
      throw error;
    }
  }

  async detach(): Promise<void> {
    chrome.debugger.onDetach.removeListener(this.onDetach);
    if (!this.attached) return;
    this.attached = false;
    try {
      await chrome.debugger.detach(this.target);
    } catch {
      // The tab may have closed or Chrome may already have detached the session.
    }
  }
}
