// The frames of a page in print. Frames of other sites, such as comment boxes and
// video players, and sandboxed ones run in processes of their own. Chrome prints
// them with their rules for paper and without backgrounds, whatever is set for the
// page around them. So every frame is prepared by itself, only by its styles.
import { documentColors } from "../shared/color-scheme";
import type { PrepareResult } from "../shared/types";
import type { DebuggerSession } from "./debugger-session";

interface FrameTree {
  frame: { id: string };
  childFrames?: FrameTree[];
}

interface Evaluated<T> {
  result: { value?: T };
}

interface FrameSession {
  sessionId: string;
  // The session of the page around it.
  ownerSessionId?: string;
  // What the frame answered: what is in it, and whether it sees a computer that is
  // set to dark colors.
  answer?: { tree: FrameTree; prefersDark: boolean };
}

// An export waits no longer than this for its frames, and not as long for one that
// does not answer at all.
const TIME_LIMIT_MS = 1_000;
const ANSWER_LIMIT_MS = 400;
// Frames are announced before the answer that they were looked for, but nothing
// guarantees it.
const ANNOUNCEMENT_DELAY_MS = 20;
// After an interrupted export a frame gives up its temporary styles by itself.
const STYLES_KEPT_MS = 120_000;
// Older versions do not let an extension into the processes of other sites.
const FRAME_SESSIONS_SINCE = 125;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// The media that a document sees on screen. In print, Chrome would take every
// computer for one that is set to light colors.
export function screenMedia(prefersDark: boolean): object {
  return { media: "screen", features: [{ name: "prefers-color-scheme", value: prefersDark ? "dark" : "light" }] };
}

// The frames inside the one at the top of the tree.
const framesIn = ({ childFrames = [] }: FrameTree): string[] =>
  childFrames.flatMap((child) => [child.frame.id, ...framesIn(child)]);

// Runs inside a frame. Keep it self-contained: it gets what it needs as arguments.
function dressFrame(
  colorsOf: typeof documentColors, isOwnerDark: boolean, isPrintedPlain: boolean, isPrintedApart: boolean, keptMs: number
): void {
  const { prefersDark, isDark, isAutomatic, background, canvas } = colorsOf();
  const root = document.documentElement;
  const automatic = prefersDark ? [root, document.body].filter((element) => element && isAutomatic(element)) : [];
  // Older versions know the property by its former name only.
  const printed = "-webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;";
  const rules = [
    `* { ${printed} }`,
    ...automatic.map((element) => `${element.localName} { color-scheme: dark !important; }`)
  ];
  // What lies behind everything belongs to no element. To have it printed, there
  // is no other way than to draw it once more. A frame shows the page around it
  // where it has no background, unless only one of the two is drawn in dark colors.
  // A frame that nothing was ever loaded into always does.
  const isUnused = document.URL.startsWith("about:blank") && !navigation.currentEntry;
  const isOpaque = isDark(root) !== isOwnerDark && !isUnused;
  if (isOpaque || (isPrintedPlain && background)) {
    const color = isOpaque ? `rgb(${canvas})` : background!.backgroundColor;
    if (root instanceof SVGElement) {
      // A drawing cannot hold the box, but its root can have shadows around and inside.
      rules.push(`:root { box-shadow: 0 0 0 100vmax ${color}, inset 0 0 0 100vmax ${color} !important; }`);
    } else {
      // Pictures are placed by the box of the root, or by the window of the frame,
      // and are repeated from there in all directions.
      const { left, top, width, height } = background?.backgroundAttachment === "fixed"
        ? new DOMRect(0, 0, innerWidth, innerHeight) : root.getBoundingClientRect();
      const layers = ["image", "position", "size", "repeat"].map((name) => `background-${name}`)
        .map((name) => `${name}: ${background?.getPropertyValue(name) || "initial"} !important;`).join(" ");
      const box = getComputedStyle(root, "::before").content === "none" ? "::before" : "::after";
      rules.push(`:root${box} {
        all: initial !important; content: "" !important; position: fixed !important; padding: 100vmax !important;
        left: calc(${left}px - 100vmax) !important; top: calc(${top}px - 100vmax) !important;
        width: ${width}px !important; height: ${height}px !important; background-origin: content-box !important;
        z-index: -2147483648 !important; pointer-events: none !important; ${printed}
        background-color: ${color} !important; ${layers}
      }`);
    }
  }
  // Chrome prints a scrolled frame lower than it is, by as much as it is scrolled,
  // over the page. So it goes to its top, and its content moves up instead. Nobody
  // can see that, and the scripts of the frame are not told.
  const { scrollX, scrollY } = window;
  const isMoved = isPrintedApart && (scrollX !== 0 || scrollY !== 0);
  if (isMoved) rules.push(`:root { position: relative !important; inset: ${-scrollY}px auto auto ${-scrollX}px !important; }`);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(rules.join("\n"));
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  const dressed = new AbortController(), quiet = new AbortController();
  const undress = () => {
    if (dressed.signal.aborted) return;
    dressed.abort();
    // Its scripts can have scrolled the frame meanwhile.
    const { scrollX: moreX, scrollY: moreY } = window;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== sheet);
    if (!isMoved) return;
    scrollTo({ left: scrollX + moreX, top: scrollY + moreY, behavior: "instant" });
    requestAnimationFrame(() => setTimeout(() => quiet.abort(), 100));
  };
  if (isMoved) {
    for (const type of ["scroll", "scrollend"]) {
      addEventListener(type, (event) => event.stopImmediatePropagation(), { capture: true, signal: quiet.signal });
    }
    // Whoever uses the frame meanwhile gets it back at once.
    for (const type of ["wheel", "pointerdown", "keydown"]) {
      addEventListener(type, undress, { capture: true, passive: true, signal: dressed.signal });
    }
    scrollTo({ left: 0, top: 0, behavior: "instant" });
  }
  setTimeout(undress, keptMs);
  Object.assign(globalThis, { undress });
}

export class EmbeddedFrames {
  // The frames in other processes.
  private readonly sessions: FrameSession[] = [];
  // The frames that were changed: where to reach them for undoing it.
  private readonly dressed: Array<{ sessionId?: string; contextId: number }> = [];
  private isOver = false;

  constructor(
    private readonly session: DebuggerSession, private readonly page: Pick<PrepareResult, "prefersDark" | "isDark">
  ) {}

  get count(): number {
    return this.dressed.length;
  }

  private get hasDarkColors(): boolean {
    return this.page.prefersDark || this.page.isDark;
  }

  // Never fails: a frame that cannot be prepared is printed as Chrome does it.
  async prepare(): Promise<void> {
    chrome.debugger.onEvent.addListener(this.onEvent);
    try {
      await Promise.race([this.prepareAll(), wait(TIME_LIMIT_MS)]);
    } catch {
      // The page itself is printed either way.
    } finally {
      this.isOver = true;
      chrome.debugger.onEvent.removeListener(this.onEvent);
    }
  }

  async restore(): Promise<void> {
    const undone = this.dressed.map(({ sessionId, contextId }) =>
      this.session.send("Runtime.evaluate", { expression: "undress()", contextId }, sessionId));
    await Promise.race([Promise.allSettled(undone), wait(TIME_LIMIT_MS)]);
  }

  private readonly onEvent = (source: chrome.debugger.DebuggerSession, method: string, params?: object): void => {
    if (source.tabId !== this.session.target.tabId || method !== "Target.attachedToTarget") return;
    this.sessions.push({ sessionId: (params as { sessionId: string }).sessionId, ownerSessionId: source.sessionId });
  };

  private async prepareAll(): Promise<void> {
    if (Number(/Chrom(?:e|ium)\/(\d+)/.exec(navigator.userAgent)?.[1]) >= FRAME_SESSIONS_SINCE) {
      await this.findSessions();
      await wait(ANNOUNCEMENT_DELAY_MS);
      // Everything of one site shares a process, and with it the media. Colors are
      // looked at once it is set for all frames, and the page has the last word.
      for (let known = 0; known < this.sessions.length;) {
        const found = this.sessions.slice(known);
        known = this.sessions.length;
        await Promise.all(found.map((frame) => Promise.race([this.askSession(frame).catch(() => undefined), wait(ANSWER_LIMIT_MS)])));
        await wait(ANNOUNCEMENT_DELAY_MS);
      }
      if (this.sessions.length > 0) await this.session.send("Emulation.setEmulatedMedia", screenMedia(this.page.prefersDark));
    }
    // Frames in the page's own process lack something only with dark colors.
    const own = this.hasDarkColors ? await this.frameTree() : undefined;
    await Promise.allSettled([
      ...this.sessions.flatMap(({ answer, sessionId, ownerSessionId }) => (answer ? [
        this.dress(answer.tree.frame.id, answer.prefersDark, sessionId, ownerSessionId),
        ...framesIn(answer.tree).map((frameId) => this.dress(frameId, answer.prefersDark, sessionId, sessionId))
      ] : [])),
      ...(own ? framesIn(own) : []).map((frameId) => this.dress(frameId, this.page.prefersDark))
    ]);
  }

  private async askSession(frame: FrameSession): Promise<void> {
    const { sessionId } = frame;
    const [tree, prefersDark] = await Promise.all([this.frameTree(sessionId), this.setMedia(sessionId), this.findSessions(sessionId)]);
    frame.answer = { tree, prefersDark };
  }

  // Asks for a session with every frame that runs in another process.
  private async findSessions(sessionId?: string): Promise<void> {
    await this.session.send("Target.setAutoAttach", {
      autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: "iframe" }]
    }, sessionId);
  }

  // Answers whether the frame sees a computer that is set to dark colors.
  private async setMedia(sessionId: string): Promise<boolean> {
    const { result } = await this.session.send<Evaluated<boolean>>("Runtime.evaluate", {
      expression: "matchMedia('(prefers-color-scheme: dark)').matches", returnByValue: true
    }, sessionId);
    await this.session.send("Emulation.setEmulatedMedia", screenMedia(result.value === true), sessionId);
    return result.value === true;
  }

  private async frameTree(sessionId?: string): Promise<FrameTree> {
    return (await this.session.send<{ frameTree: FrameTree }>("Page.getFrameTree", {}, sessionId)).frameTree;
  }

  private async dress(frameId: string, prefersDark: boolean, sessionId?: string, ownerSessionId?: string): Promise<void> {
    // With light colors all around, a frame sees dark ones only if its element is
    // drawn in them.
    const [{ executionContextId: contextId }, isOwnerDark] = await Promise.all([
      this.session.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId, worldName: "Save Web as PDF" }, sessionId),
      this.hasDarkColors ? this.isOwnerDark(frameId, ownerSessionId).catch(() => prefersDark) : prefersDark
    ]);
    if (this.isOver) return;
    this.dressed.push({ sessionId, contextId });
    await this.session.send("Runtime.evaluate", {
      expression: `(${dressFrame})(${documentColors}, ${isOwnerDark}, ${sessionId !== undefined}, ${sessionId !== ownerSessionId}, ${STYLES_KEPT_MS})`,
      contextId
    }, sessionId);
  }

  // Whether the element that holds the frame is drawn in dark colors.
  private async isOwnerDark(frameId: string, sessionId?: string): Promise<boolean> {
    const { backendNodeId } = await this.session.send<{ backendNodeId: number }>("DOM.getFrameOwner", { frameId }, sessionId);
    const { object } = await this.session.send<{ object: { objectId: string } }>("DOM.resolveNode", { backendNodeId }, sessionId);
    const { result } = await this.session.send<Evaluated<boolean>>("Runtime.callFunctionOn", {
      objectId: object.objectId, functionDeclaration: `function() { return (${documentColors})().isDark(this); }`, returnByValue: true
    }, sessionId);
    return result.value === true;
  }
}
