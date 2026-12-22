import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

// Real Chrome runs production page preparation and PDF generation on fixtures
// for the captured range: feeds that drop, recycle or keep their items, a long
// blank tail, overlays fixed to the viewport, and viewport-height boxes from a
// cross-origin stylesheet. Only Chrome API transport is bridged.
const root = process.cwd();
const fixtures = path.join(root, 'scripts/fixtures/capture-range');
const bundle = await build({
  stdin: { contents: `
    import { preparePage, cleanupPage, freezeViewportSizes, describeHorizontalOverflow, neutralizeHorizontalOverflow, undoHorizontalOverflow } from './src/page/page-preparer';
    import { generatePdf } from './src/background/pdf-generator';
    globalThis.testOverflowSteps = async () => {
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
      return { before, step1, after1, step2, after2, restored, describe: describeHorizontalOverflow() };
    };
    globalThis.testCapture = async () => {
      const prepared = await preparePage(new AbortController().signal, { header: 'none', footer: 'none', timestamp: '' });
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
        restored: !document.querySelector('[data-swp-feed-capture]') && !document.querySelector('[data-swp-preparation]') };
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
const bridge = `<script>globalThis.chrome={i18n:{getMessage:key=>key,getUILanguage:()=>'en'},runtime:{sendMessage:async()=>({ok:false})},scripting:{executeScript:async options=>[{frameId:0,result:options.func()}]},debugger:{attach:async()=>{},detach:async()=>{},sendCommand:async(_,method,params)=>(await fetch('/cdp',{method:'POST',body:JSON.stringify({method,params})})).json()}};</script>`;
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/cdp') {
      let body = ''; for await (const chunk of request) body += chunk;
      const { method, params } = JSON.parse(body);
      response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(await send(method, params))); return;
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
chrome = spawn(executable, [`--headless=${process.env.CHROME_HEADLESS_MODE || 'new'}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe', '--window-size=1280,900', `--user-data-dir=${profile}`], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
chrome.stdio[4].on('data', chunk => {
  buffer += chunk;
  while (buffer.includes('\0')) {
    const offset = buffer.indexOf('\0'), packet = buffer.slice(0, offset); buffer = buffer.slice(offset + 1);
    if (!packet) continue;
    const message = JSON.parse(packet), task = pending.get(message.id);
    if (task) { pending.delete(message.id); message.error ? task.reject(Error(message.error.message)) : task.resolve(message.result); }
  }
});

const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
async function readPdf(base64) {
  const task = getDocument({ data: new Uint8Array(Buffer.from(base64, 'base64')), useSystemFonts: true, isEvalSupported: false });
  const document = await task.promise;
  const pages = [];
  const scales = [];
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
      text += (await page.getTextContent()).items.map(item => item.str || '').join(' ') + ' ';
    }
  } finally { await task.destroy(); }
  return { pages, scales, total: pages.reduce((sum, height) => sum + height, 0), text };
}

function feedItems(text) {
  const ids = [...text.matchAll(/ITEM (\d+)/g)].map(match => Number(match[1]));
  const unique = new Set(ids);
  const last = Math.max(...ids);
  const missing = [];
  for (let id = 0; id <= last; id++) if (!unique.has(id)) missing.push(id);
  return { count: ids.length, duplicates: ids.length - unique.size, missing, last };
}

try {
  console.log('Browser', (await send('Browser.getVersion', {}, null)).product);
  const target = await send('Target.createTarget', { url: 'about:blank' }, null);
  browserSession = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, null)).sessionId;
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const run = async file => {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/${file}` });
    for (let n = 0; n < 100; n++) { if (await evaluate("document.readyState==='complete'")) break; await wait(50); }
    if (file.startsWith('cross-origin') || file.startsWith('absolute-viewport')) {
      await evaluate(`new Promise(resolve => { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = 'http://localhost:${port}/cross-origin-viewport-height.css'; link.onload = resolve; document.head.append(link); })`);
    }
    await wait(200);
    await evaluate(bundle.outputFiles[0].text);
    const result = await evaluate('testCapture()');
    assert.equal(result.failure, undefined, `${file}: ${result.failure}`);
    assert.ok(result.restored, `${file}: temporary nodes must be removed`);
    const pdf = await readPdf(result.base64);
    const diagnostics = result.prepared.diagnostics;
    // The PDF covers exactly the captured range: no blank remainder.
    assert.ok(Math.abs(pdf.total - diagnostics.exportHeight) <= 2 * pdf.pages.length + 1, `${file}: PDF height ${pdf.total} vs range ${diagnostics.exportHeight}`);
    assert.ok(pdf.pages.every(height => Math.abs(height - pdf.pages[0]) < 1), `${file}: pages must have equal height`);
    assert.equal(result.optimizeLastPage, false, `${file}: pages already end at the captured range`);
    assert.ok(pdf.scales.every(scale => Math.abs(scale - 0.75) < 0.002), `${file}: page drawn at ${pdf.scales} pt per CSS px; Chrome shrank it`);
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
    console.log('fixed-overlays.html OK', { pdf: Math.round(pdf.total) });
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
    // Chrome 159 counted content clipped by carousels when deciding to
    // shrink the printed page (Michelin Guide Japan). Chrome here does not, so
    // the steps that remove that overflow are checked on the layout directly.
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/clipped-carousels.html` });
    for (let n = 0; n < 100; n++) { if (await evaluate("document.readyState==='complete'")) break; await wait(50); }
    await wait(200);
    await evaluate(bundle.outputFiles[0].text);
    const steps = await evaluate('testOverflowSteps()');
    assert.ok(steps.before.outside > 0 && steps.before.crossing > 0, 'fixture must clip overflow past the page edge');
    assert.equal(steps.after1.outside, 0, 'step 1 removes what lies entirely outside the clip');
    assert.equal(steps.after2.outside, 0);
    assert.equal(steps.after2.crossing, 0, 'step 2 leaves nothing past the page edge');
    for (const state of [steps.after1, steps.after2, steps.restored]) assert.equal(state.height, steps.before.height, 'page height unchanged');
    assert.deepEqual(steps.restored, steps.before, 'undo restores the page');
    const { pdf } = await run('clipped-carousels.html');
    assert.ok(pdf.text.includes('FOOTER_END'));
    console.log('clipped-carousels.html OK', { before: steps.before, after1: steps.after1, after2: steps.after2 });
  }
  {
    // Chrome shrinks the page for positioned slides that their carousel clips.
    const { pdf, result } = await run('absolute-slides.html');
    const { measured, steps } = result.diagnostics.shrink;
    assert.ok(measured < 0.6, 'first print must have been shrunk');
    assert.deepEqual(steps.map(step => [step.step, step.kept]), [[1, true]], 'step 1 must restore full scale');
    assert.ok(pdf.text.includes('SLIDE 0') && pdf.text.includes('FOOTER_END'));
    console.log('absolute-slides.html OK', { firstScale: measured, steps: steps.length });
  }
  console.log('Capture range integration: OK');
} finally {
  chrome.kill('SIGTERM'); await wait(500); server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
