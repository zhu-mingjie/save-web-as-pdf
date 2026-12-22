// Keeps the service worker alive while it works for this page.
export class Keepalive {
  private port: chrome.runtime.Port | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  start(): void {
    this.stop();
    this.port = chrome.runtime.connect({ name: "export-keepalive" });
    this.port.postMessage({ type: "PING" });
    this.timer = setInterval(() => this.port?.postMessage({ type: "PING" }), 20_000);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.port?.disconnect();
    this.port = null;
  }
}
