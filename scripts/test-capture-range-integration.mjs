import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

// Real Chrome runs production page preparation and PDF generation on fixtures
// for the captured range: feeds that drop, recycle or keep their items, very
// long pages, content revealed on scroll or inside a scrolling pane, a long
// blank tail, overlays fixed to the viewport, and lengths in viewport units.
// Only Chrome API transport is bridged.
const root = process.cwd();
const fixtures = path.join(root, 'scripts/fixtures/capture-range');
const bundle = await build({
  stdin: { contents: `
    import { preparePage, cleanupPage, freezeViewportSizes, describeHorizontalOverflow, neutralizeHorizontalOverflow, undoHorizontalOverflow } from './src/page/page-preparer';
    import { generatePdf } from './src/background/pdf-generator';
    // Styles that an export could leave behind: with !important, or empty.
    const oddStyles = () => [...document.querySelectorAll('[style]')].map(element => element.getAttribute('style')).filter(style => !style || style.includes('!important')).join('|');
    const isClean = before => oddStyles() === before &&
      !document.querySelector('[data-swp-feed-capture], [data-swp-preparation], [data-swp-reveal], [data-swp-hidden]');
    globalThis.testOverflowSteps = async () => {
      const stylesBefore = oddStyles();
      const measure = () => {
        const pageWidth = document.documentElement.clientWidth;
        const rendered = [...document.querySelectorAll('.row > .slide, .row > .slide *')].filter(element => element.getBoundingClientRect().width > 0);
        const outside = rendered.filter(element => {
          const clip = element.closest('.carousel, .bleed').getBoundingClientRect();
          return element.getBoundingClientRect().left >= clip.right - 0.5;
        }).length;
        const crossing = rendered.filter(element => element.getBoundingClientRect().right > pageWidth + 0.5).length;
        return { outside, crossing, height: document.documentElement.scrollHeight, visible: rendered.length };
      };
      await preparePage(new AbortController().signal, { header: 'none', footer: 'none', timestamp: '' });
      const before = measure();
      const step1 = neutralizeHorizontalOverflow(1);
      const after1 = measure();
      undoHorizontalOverflow();
      const step2 = neutralizeHorizontalOverflow(2);
      const after2 = measure();
      undoHorizontalOverflow();
      const restored = measure();
      await cleanupPage();
      return { before, step1, after1, step2, after2, restored, clean: isClean(stylesBefore), describe: describeHorizontalOverflow() };
    };
    globalThis.testRejection = async () => {
      const stylesBefore = oddStyles(), startedAt = performance.now();
      const error = await preparePage(new AbortController().signal).then(() => undefined, error => error.message);
      return { error, durationMs: performance.now() - startedAt, clean: isClean(stylesBefore) };
    };
    globalThis.testCapture = async (decorations = { header: 'none', footer: 'none', timestamp: '' }) => {
      const stylesBefore = oddStyles();
      const prepared = await preparePage(new AbortController().signal, decorations);
      const markers = [...document.querySelectorAll('[data-marker]')].map(element => ({
        text: element.textContent, top: element.getBoundingClientRect().top + scrollY, size: Number.parseFloat(getComputedStyle(element).fontSize)
      }));
      const revealed = [...document.querySelectorAll('.reveal')].map(element => {
        const box = element.getBoundingClientRect();
        return { text: element.textContent, opacity: Number(getComputedStyle(element).opacity), x: Math.round(box.left - element.offsetLeft), y: Math.round(box.top + scrollY - element.offsetTop), height: Math.round(box.height - element.offsetHeight) };
      });
      const loadedImages = [...document.images].filter(image => image.naturalWidth > 1).length;
      let generated, failure;
      try { generated = await generatePdf(1, prepared, { pinViewportSizes: async () => freezeViewportSizes(), horizontalOverflow: async action => action === 'describe' ? describeHorizontalOverflow() : action === 'undo' ? (undoHorizontalOverflow(), 0) : neutralizeHorizontalOverflow(action === 'step1' ? 1 : 2) }); }
      catch (error) { failure = error.message; }
      finally { await cleanupPage(); }
      let base64 = '';
      if (generated) {
        let binary = ''; for (let n = 0; n < generated.pdf.length; n += 8192) binary += String.fromCharCode(...generated.pdf.subarray(n, n + 8192));
        base64 = btoa(binary);
      }
      return { prepared, diagnostics: generated?.diagnostics, optimizeLastPage: generated?.optimizeLastPage, failure, base64,
        markers, revealed, loadedImages, restored: isClean(stylesBefore) };
    };
  `, resolveDir: root, loader: 'ts' },
  bundle: true, format: 'iife', target: 'chrome120', write: false
});

let nextId = 0, buffer = '', browserSession, chrome;
const pending = new Map();
const send = (method, params = {}, sessionId = browserSession) => new Promise((resolve, reject) => {
  const id = ++nextId;
  const timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); }, 60_000);
  pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
  chrome.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const bridge = `<script>{
  const listeners = new Set();
  const sendCommand = async ({ sessionId }, method, params) => {
    const response = await fetch('/cdp', { method: 'POST', body: JSON.stringify({ method, params, sessionId }) });
    const { result, error, events } = await response.json();
    for (const event of events) for (const listener of listeners) listener({ tabId: 1, sessionId: event.sessionId }, event.method, event.params);
    if (error) throw Error(error);
    return result;
  };
  globalThis.chrome = {
    tabs: { getZoom: async () => 1 },
    i18n: { getMessage: key => key, getUILanguage: () => 'en' },
    runtime: { sendMessage: async () => ({ ok: false }) },
    scripting: { executeScript: async options => [{ frameId: 0, result: options.func() }] },
    debugger: {
      onDetach: { addListener() {}, removeListener() {} },
      onEvent: { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener) },
      attach: async () => {},
      detach: () => sendCommand({}, 'Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }),
      sendCommand
    }
  };
}</script>`;
// What Chrome says about the frames of the page, for the extension.
const frameEvents = [];
let mediaRequests = 0;
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/media/')) {
      mediaRequests += 1;
      if (!url.pathname.endsWith('.svg')) { response.statusCode = 404; response.end(); return; }
      response.setHeader('content-type', 'image/svg+xml');
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#9c9"/></svg>'); return;
    }
    if (url.pathname === '/cdp') {
      let body = ''; for await (const chunk of request) body += chunk;
      const { method, params, sessionId } = JSON.parse(body);
      const outcome = await send(method, params, sessionId ?? browserSession).then(result => ({ result }), error => ({ error: error.message }));
      response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ ...outcome, events: frameEvents.splice(0) })); return;
    }
    const file = path.join(fixtures, path.basename(url.pathname));
    if (file.endsWith('.css')) { response.setHeader('content-type', 'text/css'); response.end(await readFile(file)); return; }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end((await readFile(file, 'utf8')) + bridge);
  } catch (error) { response.statusCode = 500; response.end(String(error)); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const profile = await mkdtemp(path.join(os.tmpdir(), 'swp-capture-'));
const executable = process.env.CHROME_PATH ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');
// Results must not depend on the window or on the scaling of the display.
const windowArguments = [`--window-size=${process.env.CHROME_WINDOW_SIZE || '1280,900'}`, `--force-device-scale-factor=${process.env.CHROME_SCALE || '1'}`];
const launch = (...more) => {
  chrome = spawn(executable, [`--headless=${process.env.CHROME_HEADLESS_MODE || 'new'}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', '--site-per-process', ...windowArguments, ...more, `--user-data-dir=${profile}`], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  chrome.stdio[4].on('data', chunk => {
    buffer += chunk;
    while (buffer.includes('\0')) {
      const offset = buffer.indexOf('\0'), packet = buffer.slice(0, offset); buffer = buffer.slice(offset + 1);
      if (!packet) continue;
      const message = JSON.parse(packet), task = pending.get(message.id);
      if (task) { pending.delete(message.id); message.error ? task.reject(Error(message.error.message)) : task.resolve(message.result); }
      if (message.method === 'Target.attachedToTarget' && message.sessionId) frameEvents.push({ ...message, sessionId: message.sessionId === browserSession ? undefined : message.sessionId });
    }
  });
};
const close = async () => { chrome.kill('SIGTERM'); await wait(500); };

const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
async function readPdf(base64) {
  const task = getDocument({ data: new Uint8Array(Buffer.from(base64, 'base64')), useSystemFonts: true, isEvalSupported: false });
  const document = await task.promise;
  const pages = [];
  const scales = [];
  const items = [];
  const fills = [];
  let text = '';
  try {
    for (let n = 1; n <= document.numPages; n++) {
      const page = await document.getPage(n);
      pages.push(page.view[3] / 72 * 96);
      // Chrome draws each page through a device transform and then a CSS
      // pixel transform; together they map 1 CSS px to 0.75 pt unless Chrome
      // shrank the page to fit content wider than the paper.
      const operators = await page.getOperatorList();
      const transforms = [];
      for (let i = 0; i < operators.fnArray.length && transforms.length < 2; i++) {
        if (operators.fnArray[i] === OPS.transform) transforms.push(operators.argsArray[i][0]);
      }
      scales.push(transforms.length === 2 ? transforms[0] * transforms[1] : undefined);
      fills.push(...operators.argsArray.filter((_, i) => operators.fnArray[i] === OPS.setFillRGBColor).map(([color]) => color));
      const content = (await page.getTextContent()).items;
      text += content.map(item => item.str || '').join(' ') + ' ';
      // Sizes and baselines in CSS px, measured from the top of the document.
      const above = pages.slice(0, -1).reduce((sum, height) => sum + height, 0);
      for (const { str, transform } of content) {
        if (str?.trim()) items.push({ text: str, size: Math.hypot(transform[2], transform[3]) / 72 * 96, left: transform[4] / 72 * 96, baseline: above + (page.view[3] - transform[5]) / 72 * 96 });
      }
    }
  } finally { await task.destroy(); }
  return { pages, scales, items, fills, total: pages.reduce((sum, height) => sum + height, 0), text };
}

function feedItems(text) {
  const ids = [...text.matchAll(/ITEM (\d+)/g)].map(match => Number(match[1]));
  const unique = new Set(ids);
  const last = Math.max(...ids);
  const missing = [];
  for (let id = 0; id <= last; id++) if (!unique.has(id)) missing.push(id);
  return { count: ids.length, duplicates: ids.length - unique.size, missing, last };
}

launch();
try {
  const { product } = await send('Browser.getVersion', {}, null), version = Number(product.match(/\/(\d+)/)[1]);
  console.log('Browser', product);
  const openTab = async () => {
    const target = await send('Target.createTarget', { url: 'about:blank' }, null);
    browserSession = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, null)).sessionId;
  };
  await openTab();
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const open = async file => {
    mediaRequests = 0;
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/${file}` });
    for (let n = 0; n < 100; n++) { if (await evaluate("document.readyState==='complete'")) break; await wait(50); }
    if (file.startsWith('cross-origin') || file.startsWith('absolute-viewport')) {
      await evaluate(`new Promise(resolve => { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = 'http://localhost:${port}/cross-origin-viewport-height.css'; link.onload = resolve; document.head.append(link); })`);
    }
    if (file.startsWith('embedded-frames')) await evaluate('scrolled.then(() => true)');
    await wait(200);
    await evaluate(bundle.outputFiles[0].text);
  };
  const run = async (file, printScale = 1, decorations) => {
    await open(file);
    const result = await evaluate(`testCapture(${decorations ? JSON.stringify(decorations) : ''})`);
    assert.equal(result.failure, undefined, `${file}: ${result.failure}`);
    assert.ok(result.restored, `${file}: temporary nodes, attributes and styles must be removed`);
    const pdf = await readPdf(result.base64);
    const diagnostics = result.prepared.diagnostics;
    // The PDF covers exactly the captured range: no blank remainder.
    assert.ok(Math.abs(pdf.total - diagnostics.exportHeight * printScale) <= 2 * pdf.pages.length + 1, `${file}: PDF height ${pdf.total} vs range ${diagnostics.exportHeight}`);
    assert.ok(pdf.pages.every(height => Math.abs(height - pdf.pages[0]) < 1), `${file}: pages must have equal height`);
    assert.equal(result.optimizeLastPage, false, `${file}: pages already end at the captured range`);
    assert.ok(pdf.scales.every(scale => Math.abs(scale - 0.75 * printScale) < 0.002), `${file}: page drawn at ${pdf.scales} pt per CSS px; Chrome shrank it`);
    return { result, pdf, diagnostics };
  };

  const feeds = [
    // file, expected stop reason, items must reach at least, items at most
    ['feed-virtualized.html', 'capture-limit', 60, 399],
    ['feed-recycled.html', 'capture-limit', 60, 399],
    ['feed-masonry.html', 'capture-limit', 120, 599],
    ['feed-virtualized-end.html', 'target-bottom', 39, 39],
    // Items past 29 never get content: scrolling stops once nothing new appears.
    ['feed-stalled.html', 'no-new-content', 29, 29],
    ['feed-append.html', 'loaded-boundary', 20, 200],
    ['feed-skeleton.html', 'loaded-boundary', 19, 19]
  ];
  for (const [file, stopReason, minimumLast, maximumLast] of feeds) {
    const { pdf, diagnostics } = await run(file);
    const items = feedItems(pdf.text);
    assert.equal(diagnostics.stopReason, stopReason, `${file}: stop reason`);
    assert.equal(diagnostics.captureMode, 'loaded-snapshot', `${file}: capture mode`);
    assert.equal(items.duplicates, 0, `${file}: duplicated items`);
    assert.deepEqual(items.missing, [], `${file}: missing items`);
    assert.ok(items.last >= minimumLast && items.last <= maximumLast, `${file}: captured through item ${items.last}`);
    assert.ok(pdf.text.includes('HEADER_TOP') && pdf.text.includes('FOOTER_END'), `${file}: content around the feed`);
    if (file !== 'feed-append.html' && file !== 'feed-skeleton.html') {
      assert.equal(diagnostics.feed?.virtualizedContainers, 1, `${file}: the dropping list must be rebuilt`);
      assert.equal(diagnostics.feed.assembledItems, items.count, `${file}: every captured item exported once`);
      assert.ok(diagnostics.prepared.height < diagnostics.initial.height, `${file}: estimated feed height must not be exported`);
    } else {
      assert.equal(diagnostics.feed, undefined, `${file}: lists that keep their items stay in place`);
    }
    console.log(file, 'OK', { stop: diagnostics.stopReason, items: items.count, steps: diagnostics.scrollSteps, height: Math.round(pdf.total), pages: pdf.pages.length });
  }

  {
    const { pdf, diagnostics, result } = await run('trailing-blank.html');
    assert.ok(pdf.text.includes('LAST_TEXT'), 'trailing-blank: content kept');
    assert.ok(diagnostics.exportHeight <= diagnostics.contentBottom + 32 && diagnostics.exportHeight < diagnostics.prepared.height - 4000, 'trailing-blank: blank tail left out');
    assert.equal(result.diagnostics.clipped, true);
    console.log('trailing-blank.html OK', { document: diagnostics.prepared.height, contentBottom: diagnostics.contentBottom, pdf: Math.round(pdf.total) });
  }
  {
    const { pdf, diagnostics, result } = await run('fixed-overlays.html');
    assert.equal(pdf.pages.length, 1);
    assert.equal(diagnostics.exportHeight, diagnostics.prepared.height, 'fixed overlays: whole page kept');
    assert.ok(pdf.text.includes('FOOTER_END'));
    assert.equal(result.diagnostics.clipped, false);
    // Parked outside the window: nothing to print, neither here nor on a next page.
    assert.equal(result.diagnostics.attempts.length, 1);
    assert.ok(!pdf.text.includes('CLOSED') && pdf.text.includes('FIXED IN A BOX'), 'fixed overlays: only what is outside the window is left out');
    console.log('fixed-overlays.html OK', { pdf: Math.round(pdf.total) });
  }
  for (const file of ['breakpoints.html', 'breakpoints.html?exact']) {
    // The scroll bar belongs to the window's width but not to the paper's, and
    // Chrome rounds the paper up to its own units.
    await open(file);
    const [width, outer] = await evaluate('[document.documentElement.clientWidth, innerWidth]');
    if (file.endsWith('?exact') ? outer % 32 !== 0 : width === outer) { console.log(file, 'skipped', { width, outer }); continue; }
    const { pdf, result } = await run(file);
    assert.ok(!pdf.text.includes('OTHER_LAYOUT') && pdf.text.includes('FOOTER_END'), `${file}: the layout must be the one on screen`);
    assert.equal(result.diagnostics.attempts.length, 1);
    assert.equal(await evaluate('document.documentElement.clientWidth'), width, `${file}: the scroll bar must come back`);
    console.log(file, 'OK', { page: width, window: outer, paper: result.diagnostics.plan.paperWidth * 96 });
  }
  {
    // Page breaks forced by the page's own styles would split a page that is
    // meant to be one sheet.
    const { pdf, diagnostics } = await run('forced-breaks.html');
    assert.ok(diagnostics.forcedPageBreaksNeutralized >= 4, 'forced breaks found');
    assert.equal(pdf.pages.length, 1, 'forced breaks must not split the page');
    assert.ok(pdf.text.includes('CHAPTER 3') && pdf.text.includes('FOOTER_END'));
    console.log('forced-breaks.html OK', { neutralized: diagnostics.forcedPageBreaksNeutralized });
  }
  {
    // The sheet has the size of the page, not of the paper that the page asks
    // for, and is no reason to choose the layout of a tall or narrow window.
    const conditions = "[document.styleSheets[0].cssRules[6].media, document.styleSheets[0].cssRules[7].cssRules[0].media, document.styleSheets[1].media].map(media => media.mediaText)";
    await open('print-rules.html');
    const before = await evaluate(conditions);
    const { pdf, result } = await run('print-rules.html');
    assert.equal(pdf.pages.length, 1);
    assert.equal(result.diagnostics.attempts.length, 1);
    assert.ok(!pdf.text.includes('OTHER_LAYOUT') && pdf.text.includes('SAME_LAYOUT') && pdf.text.includes('FOOTER_END'), 'print rules: the layout must be the one on screen');
    assert.ok(pdf.items.every(item => item.left < 1) && pdf.items[0].baseline < 30, 'print rules: no margins');
    assert.deepEqual(await evaluate(conditions), before, 'print rules: the conditions must be restored');
    console.log('print-rules.html OK', { pdf: Math.round(pdf.total), conditions: before });
  }
  {
    const { pdf, diagnostics, result } = await run('cross-origin-viewport-height.html');
    assert.equal(diagnostics.inaccessibleStyleSheets, 1, 'cross-origin sheet must be unreadable');
    assert.ok(result.diagnostics.pinnedViewportSizes > 0, 'viewport-height box must be pinned');
    assert.equal(result.diagnostics.clipped, false, 'pinned print must fit without clipping');
    assert.equal(pdf.pages.length, 1);
    assert.ok(pdf.text.includes('HERO') && pdf.text.includes('CARD 9') && pdf.text.includes('FOOTER_END'), 'cross-origin: all content printed');
    assert.equal(diagnostics.horizontalOverflowClipped, true, 'cross-origin: print-only overflow clipped');
    console.log('cross-origin-viewport-height.html OK', { pinned: result.diagnostics.pinnedViewportSizes, pdf: Math.round(pdf.total) });
  }
  {
    // A width in viewport-height units grows to the paper height in print;
    // without freezing it Chrome scaled the page to two thirds (Michelin
    // Guide Japan showed the same 1.5 shrink with a third of the sheet blank).
    const { pdf, diagnostics } = await run('viewport-height-width.html');
    assert.ok(diagnostics.viewportRulesFrozen > 0, 'viewport-height width must be frozen');
    assert.ok(pdf.text.includes('END_MARKER'));
    console.log('viewport-height-width.html OK', { frozen: diagnostics.viewportRulesFrozen, pdf: Math.round(pdf.total) });
  }
  {
    // A box placed by viewport-height units from an unreadable stylesheet,
    // positioned against the page itself, escapes the root/body clip. Chrome
    // shrank the first print to two thirds; the export detects that from the
    // PDF, pins the moved lengths and prints again at full scale.
    const { pdf, result } = await run('absolute-viewport-left.html');
    assert.ok(result.diagnostics.shrink.measured < 0.6, 'first print must have been shrunk');
    assert.deepEqual(result.diagnostics.shrink.steps.map(step => [step.step, step.kept]), [[0, true]]);
    assert.ok(pdf.text.includes('FOOTER_END'));
    console.log('absolute-viewport-left.html OK', { firstScale: result.diagnostics.shrink.measured, pinned: result.diagnostics.pinnedViewportSizes });
  }
  {
    // Chrome does not shrink the print for these rows of flex items, as it does
    // for the slides below and on Michelin Guide Japan, so the steps that remove
    // clipped overflow are checked on the layout directly.
    await open('clipped-carousels.html');
    const steps = await evaluate('testOverflowSteps()');
    assert.ok(steps.before.outside > 0 && steps.before.crossing > 0, 'fixture must clip overflow past the page edge');
    assert.equal(steps.after1.outside, 0, 'step 1 removes what lies entirely outside the clip');
    assert.equal(steps.after2.outside, 0);
    assert.equal(steps.after2.crossing, 0, 'step 2 leaves nothing past the page edge');
    for (const state of [steps.after1, steps.after2, steps.restored]) assert.equal(state.height, steps.before.height, 'page height unchanged');
    assert.deepEqual(steps.restored, steps.before, 'undo restores the page');
    assert.ok(steps.clean, 'a length frozen before the undone step must be restored too');
    const { pdf } = await run('clipped-carousels.html');
    assert.ok(pdf.text.includes('FOOTER_END'));
    console.log('clipped-carousels.html OK', { before: steps.before, after1: steps.after1, after2: steps.after2 });
  }
  for (const file of ['absolute-slides.html', 'absolute-slides.html?page', 'absolute-slides.html?long']) {
    // Chrome shrinks the page for positioned slides that their carousel or the
    // page clips.
    const { pdf, result } = await run(file);
    const { measured, steps } = result.diagnostics.shrink;
    assert.ok(measured < 0.6, 'first print must have been shrunk');
    assert.deepEqual(steps.map(step => [step.step, step.kept]), [[1, true]], 'step 1 must restore full scale');
    assert.ok(pdf.text.includes('SLIDE 0') && pdf.text.includes('FOOTER_END'));
    assert.equal(pdf.pages.length, result.diagnostics.plan.estimatedPageCount);
    console.log(file, 'OK', { firstScale: measured, steps: steps.length, pages: pdf.pages.length });
  }
  {
    // Text, margins, offsets, grid rows and transforms in viewport units, from
    // nested rules, imported and constructed sheets and a shadow tree: all of
    // them must print at their screen size, without a second print.
    const { pdf, result } = await run('viewport-units.html');
    assert.equal(result.diagnostics.attempts.length, 1, 'viewport units: every length is known before printing');
    assert.equal(result.diagnostics.pinnedViewportSizes, 0);
    const found = result.markers.map(marker => ({ ...marker, ...pdf.items.find(item => item.text === marker.text) && { printed: pdf.items.find(item => item.text === marker.text) } }));
    const reference = found.find(marker => marker.text === 'RAISED');
    for (const marker of found) {
      assert.ok(marker.printed, `viewport units: ${marker.text} is missing`);
      assert.ok(Math.abs(marker.printed.size - marker.size) < 0.5, `viewport units: ${marker.text} printed at ${marker.printed.size}px instead of ${marker.size}px`);
      if (marker.size !== reference.size) continue;
      const moved = (marker.printed.baseline - reference.printed.baseline) - (marker.top - reference.top);
      // A scaled display rounds lines and borders to other pixels than the paper.
      assert.ok(Math.abs(moved) < 3, `viewport units: ${marker.text} moved by ${moved}px`);
    }
    assert.ok(pdf.text.includes('HEADER_TOP') && pdf.text.includes('FOOTER_END'));
    console.log('viewport-units.html OK', { markers: found.length, pdf: Math.round(pdf.total) });
  }
  for (const growth of [15, 24, 130]) {
    // The sheet has to get longer instead of ending before the footer.
    await open(`print-growth.html?${growth}`);
    const left = await evaluate("document.querySelector('main').getBoundingClientRect().left");
    const result = await evaluate('testCapture()'), pdf = await readPdf(result.base64), blank = pdf.total - result.prepared.exportHeight - growth;
    assert.ok(result.restored);
    assert.equal(pdf.pages.length, 1);
    assert.ok(pdf.text.includes('SECTION 4') && pdf.text.includes('FOOTER_END'), `print growth: end of the page ${growth}px longer in print`);
    assert.ok(left > 50 && Math.abs(pdf.items.find(item => item.text === 'SECTION 0').left - left) < 2, 'print growth: the column stays in the middle');
    assert.ok(blank >= 0 && blank <= 10, `print growth: ${blank}px of blank paper after ${growth}px`);
    assert.equal(result.diagnostics.attempts.length, 3, 'print growth: a long sheet shows how long it has to be');
    console.log(`print-growth.html?${growth} OK`, { prints: result.diagnostics.attempts.length, blank: Math.round(blank) });
  }
  for (const [kind, pages, prints] of [['column', 1, 1], ['padding', 1, 3], ['hidden', 1, 2], ['hidden-long', 2, 2], ['600', 1, 4], ['2000', 3, 3]]) {
    // A column that lacks only the room for the margin below it would go to the
    // next page as a whole (CSDN). An invisible box below the end is not worth a
    // longer sheet, even if the next page repeats what is pinned to the window
    // (WeChat). What no sheet holds is kept on a second page.
    await open(`print-growth.html?${kind}`);
    const result = await evaluate('testCapture()'), pdf = await readPdf(result.base64);
    assert.ok(result.restored);
    assert.equal(pdf.pages.length, pages, `print growth ${kind}: pages`);
    assert.equal(result.diagnostics.attempts.length, prints, `print growth ${kind}: number of prints`);
    for (const text of ['HEADER_TOP', 'SECTION 0', 'SECTION 4', 'FOOTER_END', 'SIDE_COLUMN']) assert.ok(pdf.text.includes(text), `print growth ${kind}: ${text}`);
    if (kind !== 'column') assert.equal(pdf.text.split('PINNED_BOX').length - 1, pages, `print growth ${kind}: the pinned box`);
    assert.ok(!pdf.text.includes('CLOSED_PANEL'), `print growth ${kind}: a closed panel must not cover the end of the page`);
    if (kind === 'padding') assert.equal(result.diagnostics.clipped, false, 'print growth: no blank strip instead of the padding below the footer');
    if (kind !== '2000') assert.ok(pdf.total - result.prepared.exportHeight - (kind === 'padding' ? 3 : Number(kind) || 0) <= 10, `print growth ${kind}: blank paper at the end`);
    console.log(`print-growth.html?${kind} OK`, { prints: result.diagnostics.attempts.length, pages: pdf.pages.length });
  }
  {
    // The planned scale of a very wide page is no sign of Chrome shrinking it.
    const { pdf, result } = await run('wide.html', 0.8);
    assert.equal(result.diagnostics.attempts.length, 1);
    assert.deepEqual(result.diagnostics.shrink.steps, [], 'wide: nothing to undo');
    assert.ok(pdf.text.includes('FOOTER_END'));
    console.log('wide.html OK', { scale: result.diagnostics.plan.scale });
  }
  {
    const { pdf, diagnostics } = await run('content-end.html');
    assert.equal(diagnostics.exportHeight, diagnostics.prepared.height, 'content without own boxes must not be cut off');
    assert.ok(pdf.text.includes('SHADOW_END'));
    console.log('content-end.html OK', { pdf: Math.round(pdf.total) });
  }
  {
    // Far beyond the range of a feed, growing in place while images load.
    const { pdf, diagnostics, result } = await run('long-article.html');
    assert.equal(diagnostics.stopReason, 'target-bottom', 'an article is no feed');
    assert.equal(diagnostics.captureMode, 'full-page');
    assert.equal(result.loadedImages, 62, 'every image must be loaded, and none replaced by an address that is no image');
    assert.ok(diagnostics.prepared.height > 130_000 && pdf.text.includes('PARAGRAPH 59') && pdf.text.includes('FOOTER_END'));
    console.log('long-article.html OK', { height: diagnostics.prepared.height, images: result.loadedImages, pages: pdf.pages.length, steps: diagnostics.scrollSteps });
  }
  {
    await open('over-limit.html');
    const { error, durationMs, clean } = await evaluate('testRejection()');
    assert.equal(error, 'errorPageSizeLimit');
    assert.ok(durationMs < 3_000 && clean, `an impossible export must be refused at once (${Math.round(durationMs)} ms)`);
    console.log('over-limit.html OK', { refusedAfterMs: Math.round(durationMs) });
  }
  for (const file of ['reveal-on-scroll.html', 'reveal-on-scroll.html?read']) {
    const { pdf, diagnostics, result } = await run(file);
    for (const [i, { text, ...look }] of result.revealed.entries()) {
      // Fully visible and in its own place; the third kind is meant to be faint.
      assert.deepEqual(look, { opacity: i % 8 === 2 ? 0.6 : 1, x: 0, y: 0, height: 0 }, `reveal: ${text}`);
      assert.ok(new RegExp(`${text}\\b`).test(pdf.text), `reveal: ${text} is blank`);
    }
    assert.ok(!pdf.text.includes('HIDDEN MENU'), 'reveal: what never appears must stay hidden');
    assert.equal(pdf.text.match(/SLIDE \d/g)?.length, 1, 'reveal: a slide show prints one slide');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.spinner')).animationPlayState + document.querySelector('.spinner').getAnimations()[0].playState"), 'runningrunning');
    console.log(file, 'OK', { revealed: diagnostics.revealed });
  }
  {
    const { pdf, diagnostics } = await run('scroll-pane.html');
    const items = feedItems(pdf.text);
    assert.equal(diagnostics.paneExpanded, true);
    assert.deepEqual([items.count, items.duplicates, items.missing.length], [30, 0, 0], 'pane: every item exactly once');
    const baseline = text => pdf.items.find(item => item.text === text).baseline;
    const order = ['HEADER_TOP', 'INTRO', 'ITEM 0', 'ITEM 29', 'TOOLBAR', 'FOOTER_END'].map(baseline);
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'pane: the bars stay above and below');
    const paneHeight = await evaluate("document.querySelector('.pane').clientHeight");
    assert.ok(Math.abs(order[2] - order[1] - paneHeight) <= 2, `pane: a section of 100% keeps its height (${order[2] - order[1]} of ${paneHeight})`);
    assert.deepEqual(await evaluate("[document.querySelector('.pane').scrollTop, document.querySelector('.side').scrollTop]"), [500, 300], 'pane: scroll positions restored, also the one of the other pane');
    console.log('scroll-pane.html OK', { items: items.count, pdf: Math.round(pdf.total) });
  }
  {
    // The PDF is the same wherever the reader has scrolled to: bars that stick
    // to the window are in their own place and cover nothing.
    const { pdf, diagnostics, result } = await run('sticky-bars.html');
    const baseline = text => pdf.items.find(item => item.text === text).baseline;
    const inOrder = (...texts) => {
      const found = texts.map(baseline);
      for (let i = 1; i < found.length; i++) assert.ok(found[i] - found[i - 1] >= 15, `sticky: ${texts[i]} at ${found[i]} must follow ${texts[i - 1]} at ${found[i - 1]}`);
    };
    inOrder('TOPBAR', 'MENU', 'HEADING 0', 'S0 LINE 0', 'S0 LINE 29', 'ACTIONS 0', 'HEADING 1', 'S1 LINE 0', 'S1 LINE 29', 'ACTIONS 1', 'HEADING 2', 'S2 LINE 0', 'S2 LINE 29', 'ACTIONS 2', 'ROW 0', 'ROW 29', 'TOTAL', 'FOOTER_END');
    assert.ok(baseline('TOPBAR') < 50 && baseline('CONTENTS') < 150, 'sticky: the bar and the contents are at the top');
    // Beside the text it covers nothing and stays in view, as on screen.
    assert.ok(result.markers[0].top < diagnostics.viewport.height, `sticky: related links at ${result.markers[0].top}`);
    assert.ok(Math.abs(baseline('BOX ACTIONS') - baseline('BOX LINE 0') - 160) <= 2, 'sticky: the bar of a box that scrolls itself stays in view');
    assert.equal(await evaluate('scrollY'), 2500, 'sticky: scroll position restored');
    console.log('sticky-bars.html OK', { pdf: Math.round(pdf.total) });
  }
  for (const query of ['?window', '?body', '?beside', '?beside-rtl', '?desktop']) {
    const file = `full-height-body.html${query}`;
    const { pdf, diagnostics } = await run(file);
    const items = feedItems(pdf.text), { prepared, viewport } = diagnostics;
    assert.deepEqual([items.count, items.missing.length], [20, 0], `${file}: everything below the first screen`);
    assert.ok(pdf.text.includes('FAR_EDGE') && pdf.text.includes('FOOTER_END'), `${file}: whole page`);
    // What sticks out of the page does not widen it; a wider layout does.
    if (query === '?desktop') assert.equal(prepared.width, viewport.width + 420, `${file}: nothing may be cut off`);
    else assert.ok(prepared.width <= viewport.width && !pdf.text.includes('MENU'), `${file}: page is ${prepared.width} px wide`);
    console.log(file, 'OK', { width: prepared.width, pdf: Math.round(pdf.total) });
  }
  const lines = { header: 'url-time', footer: 'url', timestamp: '2026-12-22 12:00:00 UTC', fontBase64: (await readFile('assets/fonts/NotoSans-Regular.ttf')).toString('base64') };
  for (const kind of ['grouped', 'reversed', 'chunked', 'virtual', 'feed']) {
    // The newest messages, which the reader sees, or the first posts, and all
    // that follow without a gap; what the page goes on loading is left out.
    const { pdf, diagnostics } = await run(`chats.html?${kind}`, 1, lines);
    assert.ok(pdf.text.includes('2026-12-22') && pdf.items.filter(item => item.text.includes('/chats.html')).length === 2, `chats: header and footer lines around the ${kind} list`);
    const found = pdf.items.filter(item => item.text.startsWith('MESSAGE')).sort((a, b) => a.baseline - b.baseline).map(item => Number(item.text.slice(8)));
    const [oldest, newest] = [found[0], found.at(-1)];
    assert.deepEqual(found, Array.from({ length: found.length }, (_, i) => oldest + i), `chats: every message of the ${kind} list once and in order`);
    if (kind === 'feed') assert.equal(oldest, 0, 'chats: a feed begins with its first post');
    else assert.equal(newest, 999, `chats: the newest message of the ${kind} list`);
    // At most the range of a feed, 30 windows, and what is drawn around it.
    assert.ok(found.length >= 30 && found.length * 95 < 35 * diagnostics.viewport.height, `chats: ${found.length} messages of the ${kind} list`);
    assert.ok(pdf.text.includes('HEADER_TOP') && pdf.text.includes('FOOTER_END'), `chats: bars around the ${kind} list`);
    const fromEnd = await evaluate("(pane => Math.abs(pane.classList.contains('reversed') ? pane.scrollTop : pane.scrollHeight - pane.scrollTop - pane.clientHeight))(document.querySelector('#pane'))");
    // The end of a chunk is another one as soon as newer messages replace it.
    assert.ok(/feed|chunked/.test(kind) || fromEnd <= 2, `chats: the ${kind} list must go back to its end (${fromEnd})`);
    console.log(`chats.html?${kind} OK`, { messages: found.length, stop: diagnostics.stopReason, pdf: Math.round(pdf.total) });
  }
  {
    // Frames of other sites look as on screen: by their rules for the screen, with
    // their backgrounds and with light text on them. Older versions of Chrome do
    // not let an extension reach these frames.
    const { pdf, result } = await run('embedded-frames.html');
    const count = color => pdf.fills.filter(fill => fill === color).length;
    if (version >= 125) {
      const names = ['SAME', 'OTHER', 'OUTER', 'NESTED', 'SANDBOXED', 'SCROLLED'];
      assert.deepEqual(names.filter(name => !pdf.text.includes(`SCREEN ${name}`)), [], 'frames: rules for the screen');
      assert.ok(!pdf.text.includes('PAPER'));
      assert.deepEqual(['#004400', '#ffcc00', '#ffffff'].map(count), [6, 6, 6], 'frames: the backgrounds of page and box, and the text');
      const { targetInfos } = await send('Target.getTargets', { filter: [{ type: 'iframe' }] }, null);
      const apart = targetInfos.filter(({ url }) => url.includes('/embedded-frame.html'));
      assert.deepEqual([apart.length, result.diagnostics.preparedFrames], [5, 5], 'frames: the one of the same site needs nothing');
      const top = await evaluate("document.querySelector('#scrolled').getBoundingClientRect().top");
      const { baseline } = pdf.items.find(({ text }) => text === 'SCREEN SCROLLED');
      assert.ok(baseline > top && baseline < top + 20, `frames: one that is scrolled stays at its place (${baseline}, frame at ${top})`);
      for (const { targetId, url } of apart) {
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }, null);
        const { result: left } = await send('Runtime.evaluate', { expression: '[document.adoptedStyleSheets.length, scrollY, ...seen]', returnByValue: true }, sessionId);
        assert.deepEqual(left.value, url.includes('SCROLLED') ? [0, 300, 300] : [0, 0], 'frames: their styles must be removed, and they must be scrolled as before, without being told');
      }
    }
    assert.ok(pdf.text.includes('HEADER_TOP') && pdf.text.includes('SCREEN SAME') && pdf.text.includes('FOOTER_END'));
    console.log('embedded-frames.html OK', { prepared: result.diagnostics.preparedFrames });
  }
  // The window's height decides which rows a list renders at each scroll step.
  for (const [height, query, count] of [[560, '', 60], [757, '', 60], [900, '', 60], [757, '?large', 24]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height, deviceScaleFactor: 0, mobile: false });
    const file = `pane-virtual-list.html${query}`, label = `${file} at ${height} px`;
    const { pdf, diagnostics } = await run(file);
    const items = feedItems(pdf.text);
    assert.equal(diagnostics.stopReason, 'target-bottom', `${label}: a list that only measures its rows has an end`);
    assert.deepEqual([items.count, items.duplicates, items.missing.length], [count, 0, 0], `${label}: every row exactly once`);
    assert.ok(pdf.items.find(item => item.text === 'FOOTER_END').baseline > pdf.items.find(item => item.text === `ITEM ${count - 1}`).baseline, `${label}: the bar stays below`);
    console.log(`${label} OK`, { items: items.count, pdf: Math.round(pdf.total) });
  }
  await send('Emulation.clearDeviceMetricsOverride');
  for (const kind of ['guessed', 'headings', 'reused', 'moved', 'emptied']) {
    const { pdf, diagnostics } = await run(`list-kinds.html?${kind}`);
    const items = feedItems(pdf.text), rows = pdf.items.filter(item => /^(?:ITEM \d+|SAME)$/.test(item.text)).sort((a, b) => a.baseline - b.baseline);
    assert.deepEqual([items.count, items.duplicates, items.missing.length, rows.length], [40, 0, 0, 160], `list kinds: every row of the ${kind} list exactly once`);
    for (const [index, { text, baseline }] of rows.entries()) {
      assert.equal(text, index % 4 ? 'SAME' : `ITEM ${index / 4}`, `list kinds: order of the ${kind} list`);
      assert.ok(Math.abs(baseline - rows[0].baseline - index * 40) <= 2, `list kinds: row ${index} of the ${kind} list at ${baseline}`);
    }
    assert.ok(pdf.total < 160 * 40 + 100, `list kinds: no space left over from the ${kind} list (${pdf.total})`);
    console.log(`list-kinds.html?${kind} OK`, { rows: diagnostics.feed.assembledItems, pdf: Math.round(pdf.total) });
  }
  {
    const { pdf, diagnostics } = await run('virtual-table.html');
    const items = feedItems(pdf.text), count = text => pdf.items.filter(item => item.text === text).length;
    assert.deepEqual([items.count, items.duplicates, items.missing.length], [50, 0, 0], 'virtual table: every numbered row exactly once');
    assert.deepEqual([count('SAME'), count('PAID')], [150, 150], 'virtual table: rows with the same text are all kept');
    // The columns still line up with their headings.
    for (const [heading, texts] of [['NUMBER', ['ITEM 0', 'ITEM 49']], ['NAME', ['SAME']], ['STATE', ['PAID', 'OPEN']]]) {
      const { left } = pdf.items.find(item => item.text === heading);
      for (const item of pdf.items.filter(item => texts.includes(item.text))) assert.ok(Math.abs(item.left - left) <= 2, `virtual table: ${item.text} at ${item.left}, heading at ${left}`);
    }
    console.log('virtual-table.html OK', { rows: diagnostics.feed.assembledItems, pdf: Math.round(pdf.total) });
  }
  {
    const { pdf, diagnostics } = await run('feed-media.html');
    const items = pdf.items.filter(item => item.text.startsWith('ITEM'));
    assert.equal(diagnostics.feed.assembledItems, 40);
    assert.equal(items.length, 40, 'items shown after they were first copied must be visible');
    assert.deepEqual([...new Set(items.map(item => Math.round(item.size)))], [22], 'rebuilt list keeps the styles of its id');
    const { built, rendered } = await evaluate('({ built, rendered })');
    // Only the 40 exported copies count, not every copy taken on the way.
    assert.ok(built <= rendered + 40, `copies must not run constructors (${built} for ${rendered} items)`);
    assert.ok(mediaRequests <= rendered + 40, `copies must not request media (${mediaRequests} requests for ${rendered} items)`);
    console.log('feed-media.html OK', { items: items.length, built, rendered, mediaRequests });
  }
  // Chrome prints as if every computer were set to light colors.
  await close();
  launch('--blink-settings=preferredColorScheme=0');
  await openTab();
  for (const [kind, canvas] of [['root', '#121212'], ['meta', '#121212'], ['rules', '#202830'], ['none', '#ffffff']]) {
    const { pdf, result } = await run(`dark-computer.html?${kind}`, 1, lines);
    assert.ok(pdf.text.includes('DARK_RULES') && !pdf.text.includes('LIGHT_RULES'), `dark computer: the rules of the ${kind} page`);
    assert.ok(result.prepared.prefersDark && result.prepared.isDark === (canvas === '#121212'));
    const colors = new Set(pdf.fills);
    assert.ok(colors.has(canvas) && colors.has('#aa5500') && !colors.has('#00aa55'), `dark computer: background and picture of the ${kind} page (${[...colors]})`);
    assert.ok(colors.has('#121212'), 'dark computer: a section that follows the computer by itself');
    assert.ok(colors.has('#cc99ff') && !colors.has('#115511'), `dark computer: a vector image with rules of its own on the ${kind} page (${[...colors]})`);
    assert.equal(colors.has(kind === 'none' ? '#555555' : '#aaaaaa'), true, 'dark computer: header and footer lines that can be read');
    // Half of a blue background lets the browser's light canvas through, but only
    // where the page around the frame is drawn in dark colors. So does the red one
    // of a drawing, but not the green one of a frame that nothing was loaded into.
    const shinesThrough = [['#7f7fff', '#8080ff'], ['#ff7f7f', '#ff8080'], ['#7fff7f', '#80ff80']].map(half => half.some(color => colors.has(color)));
    assert.deepEqual(shinesThrough, [result.prepared.isDark, result.prepared.isDark, false], `dark computer: the frames on the ${kind} page (${[...colors]})`);
    assert.ok(pdf.text.includes('LIGHT_SECTION') && pdf.text.includes('OWN_SECTION') && pdf.text.includes('LIGHT_FRAME') && pdf.text.includes('FOOTER_END'));
    console.log(`dark-computer.html?${kind} OK`, { colors: [...colors].join(' ') });
  }
  console.log('Capture range integration: OK');
} finally {
  await close(); server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
