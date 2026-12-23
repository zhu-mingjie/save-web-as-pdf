import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir,readdir,mkdtemp,writeFile,rm } from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {createZip,validateDist,validateZip} from './release-utils.mjs';
async function load(contents) {
  const output = await build({stdin:{contents,resolveDir:process.cwd(),sourcefile:'settings-test.ts'},bundle:true,format:'esm',platform:'browser',target:'chrome120',write:false});
  return import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
}
let saved, readOverride, fail=false;
const listeners=[];
const catalogFile=locale=>JSON.parse(readFileSync(path.join('_locales',locale,'messages.json'),'utf8'));
globalThis.location={protocol:'chrome-extension:'};
globalThis.fetch=async url=>({ok:true,json:async()=>catalogFile(url.split('/')[2])});
globalThis.chrome={storage:{local:{get:async()=>readOverride?await readOverride():{'settings-v1':saved},set:async value=>{
  if(fail)throw Error('storage failed');saved=value['settings-v1'];listeners.forEach(fn=>fn({'settings-v1':{newValue:saved}},'local'));
}},onChanged:{addListener:fn=>listeners.push(fn)}},i18n:{getMessage:key=>'native:'+key,getUILanguage:()=> uiLanguage},runtime:{getURL:p=>'extension:/'+p}};
let uiLanguage='en-US';
const settings=await load('export * from "./src/shared/settings.ts"; export {formatMessage} from "./src/shared/catalogs.ts"; export * from "./src/shared/i18n.ts";');
assert.deepEqual(Object.keys(settings.LOCALES).sort(),(await readdir('_locales')).sort());
assert.deepEqual(await settings.readSettings(),{language:'auto',header:'none',footer:'none'});
assert.deepEqual(settings.normalizeSettings({language:'__proto__',header:'invalid',footer:null}),settings.DEFAULT_SETTINGS);
await settings.initializeI18n();assert.equal(settings.t('settingsTitle'),'Settings');assert.equal(settings.currentLocale(),'en');
await settings.writeSettings({language:'zh_CN',header:'url-time'});
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(settings.t('settingsTitle'),'设置');
assert.equal((await settings.readSettings()).header,'url-time');
assert.equal(settings.t('editorRemovedCount','7'),settings.formatMessage(catalogFile('zh_CN').editorRemovedCount,'7'));
fail=true;await assert.rejects(settings.writeSettings({footer:'time'}));assert.equal(saved.footer,'none');fail=false;
await settings.writeSettings({language:'auto'});await new Promise(resolve=>setTimeout(resolve,0));assert.equal(settings.t('settingsTitle'),'Settings');
// Automatic language follows Chrome's interface language; unsupported languages use English.
for(const [ui,expected,title] of [['es-419','es_419',catalogFile('es_419').settingsTitle.message],['ar-EG','ar',catalogFile('ar').settingsTitle.message],['ur-PK','en','Settings']]){
  uiLanguage=ui;await settings.initializeI18n();assert.equal(settings.currentLocale(),expected,ui);assert.equal(settings.t('settingsTitle'),title,ui);
}
uiLanguage='en-US';await settings.initializeI18n();
let finishRead;readOverride=()=>new Promise(resolve=>{finishRead=resolve});
const initializing=settings.initializeI18n();
listeners.forEach(fn=>fn({'settings-v1':{newValue:{language:'ja'}}},'local'));
finishRead({'settings-v1':{language:'auto'}});await initializing;readOverride=null;
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(settings.t('settingsTitle'),catalogFile('ja').settingsTitle.message,'stale initialization must not overwrite new selection');
const oldTimezone=process.env.TZ;
process.env.TZ="Asia/Kathmandu";assert.ok(settings.exportTimestamp(Date.UTC(2026,0,1)).endsWith("UTC+05:45"));
process.env.TZ="America/St_Johns";assert.ok(settings.exportTimestamp(Date.UTC(2026,0,1)).endsWith("UTC-03:30"));
if(oldTimezone===undefined)delete process.env.TZ;else process.env.TZ=oldTimezone;
assert.match(settings.exportTimestamp(Date.UTC(2026,9,9)),/^2026-10-\d\d \d\d:\d\d:\d\d UTC[+-]\d\d:\d\d$/);
assert.equal(settings.formatMessage({message:'$COUNT$ $$',placeholders:{count:{content:'$1'}}},'7'),'7 $');
const nativeIterator=ReadableStream.prototype[Symbol.asyncIterator];
delete ReadableStream.prototype[Symbol.asyncIterator];
await load('import "./src/shared/browser-compat.ts"; export const loaded=true;');
let canceled=false;
const stream=new ReadableStream({start(controller){controller.enqueue('one');controller.enqueue('two');},cancel(){canceled=true;}});
for await(const value of stream){assert.equal(value,'one');break;}
assert.equal(canceled,true);assert.equal(stream.locked,false);
const values=[];for await(const value of new ReadableStream({start(c){c.enqueue(1);c.close();}}))values.push(value);
assert.deepEqual(values,[1]);
ReadableStream.prototype[Symbol.asyncIterator]=nativeIterator;
const generator=await load('export {generatePdf} from "./src/background/pdf-generator.ts"; export {pdfRest} from "./src/background/pdf-content.ts";');
// A box with a shadow or some transparency is a group, which Chrome draws again
// for every page, under another name and with other numbers for screen readers.
const groups=(first,second)=>new TextEncoder().encode(`%PDF-1.7
1 0 obj <</Type /Page /Contents 2 0 R>> endobj 2 0 obj <<>> stream\nq 1 0 0 1 0 40 cm /X5 Do Q\nendstream endobj
3 0 obj <</Type /Page /Contents 4 0 R>> endobj 4 0 obj <<>> stream\n0 0 9 9 re f q 1 0 0 1 0 20 cm 1 0 0 1 0 20 cm /X6 Do Q\nendstream endobj
5 0 obj <</Subtype /Form>> stream\n/G9 gs /P <</MCID 8 >>BDC /X7 Do EMC\nendstream endobj 6 0 obj <</Subtype /Form>> stream\n/G10 gs /P <</MCID 0 >>BDC /X8 Do EMC\nendstream endobj
7 0 obj <</Subtype /Image>> stream\n${first}\nendstream endobj 8 0 obj <</Subtype /Image>> stream\n${second}\nendstream endobj %%EOF`);
assert.equal(await generator.pdfRest(groups('shadow','shadow')),'nothing');
assert.equal(await generator.pdfRest(groups('shadow','photos')),'content');
const {info}=console;console.info=()=>undefined;
let printNumber=0, lastPdf, detached=0;
// What Chrome draws on the pages of a sheet of this height in CSS pixels: texts at
// a distance from the upper edge.
const text=(glyphs,top)=>height=>`BT /F4 12 Tf 1 0 0 1 6 ${(height-top)*0.75} Tm <${glyphs}> Tj ET\n`;
const bar=text('0b',20),article=text('0a',1100),moved=text('0f',20),outline=()=>'1 1 m 9 1 l 9 9 l f\n',background=height=>`0 0 720 ${height*0.75} re f\n`;
let draw=()=>[[article]];
let currentDom={width:960,height:1200},contentHeight=1200;
let zoom=1;const overrides=[];
chrome.tabs={getZoom:async()=>zoom};
chrome.scripting={executeScript:async()=>[{frameId:0,result:currentDom}]};
chrome.debugger={onDetach:{addListener(){},removeListener(){}},onEvent:{addListener(){},removeListener(){}},attach:async()=>{},detach:async()=>{detached++;},sendCommand:async(_,method,params)=>{
  if(method==='Emulation.setDeviceMetricsOverride')overrides.push(params);
  if(method==='Page.getLayoutMetrics')return {cssContentSize:{width:960,height:contentHeight}};
  if(method==='Page.printToPDF'){
    printNumber++;const height=params.paperHeight*96,pages=draw(height).slice(0,params.pageRanges?Number(params.pageRanges.split('-').at(-1)):undefined);
    lastPdf=btoa('%PDF-1.7\n'+pages.map((marks,index)=>`${2*index+1} 0 obj <</Type /Page /MediaBox [0 0 720 ${height*0.75}] /Contents ${2*index+2} 0 R>> endobj\n${2*index+2} 0 obj <<>> stream\n${marks.map(mark=>mark(height)).join('')}endstream endobj\n`).join('')+'%%EOF');
    return {stream:'test'};
  }
  if(method==='IO.read')return {data:lastPdf,base64Encoded:true,eof:true};
  return {};
}};
const generate=async(pages,{exportHeight=1200,innerBottom=exportHeight-6}={})=>{
  draw=pages;printNumber=0;detached=0;
  const {optimizeLastPage,diagnostics}=await generator.generatePdf(1,{width:960,height:1200,exportHeight,captureMode:'full-page',diagnostics:{prepared:{},innerBottom}});
  assert.equal(detached,1);
  const extras=diagnostics.attempts.map(({paperHeight,pageRanges})=>Math.round(paperHeight*96-exportHeight)+(pageRanges?' cut':''));
  return [extras.join(', '),diagnostics.clipped,optimizeLastPage];
};
// A print that needs a little more room gets it: a long sheet shows how much.
assert.deepEqual(await generate(height=>height>=1201+20?[[bar,article,text('0f',1210)]]:[[bar,article],[bar,moved]]),['1, 332, 26',false,false]);
// One with nothing on the next page but its background and what is fixed to the
// window is cut off at the end of the captured range.
assert.deepEqual(await generate(()=>[[background,bar,article],[background,bar]]),['1, 1 cut',true,false]);
// Neither does the last bit of a background need another sheet. The padding
// below a footer does, because Chrome moves it as a whole: it was a blank strip.
const box=(top,bottom)=>height=>`0 ${(height-bottom)*0.75} 720 ${(bottom-top)*0.75} re f\n`;
assert.deepEqual(await generate(()=>[[bar,article],[bar,box(0,3)]]),['1, 1 cut',true,false]);
assert.deepEqual(await generate(height=>height>=1203?[[bar,article,box(1000,1203)]]:[[bar,article,box(1000,1128)],[bar,box(0,75)]],{innerBottom:1200}),['1, 332, 8',false,false]);
assert.deepEqual(await generate(()=>[[bar,article],[bar,box(0,75)]]),['1, 332, 1284, 1 cut',true,false]);
// A background as tall as the page can end lower than the content that needs room.
const main=height=>`0 ${(height-1200)*0.75} 720 900 re f\n`;
assert.deepEqual(await generate(height=>height>=1201+25?[[main,bar,text('0f',1115)]]:[[main,bar],[main,moved]],{innerBottom:1094}),['1, 332, 31',false,false]);
// If the end of the content does not explain it, a few lengths are tried. The
// sheet is cut where everything fits, not where it was still on the next page.
assert.deepEqual(await generate(height=>height>=1235?[[bar,article],[bar]]:[[bar],[bar,article]]),['1, 332, 21, 41, 41 cut',true,false]);
// What hangs on the lower edge of the window says nothing about the length, even
// if Chrome draws it on one of the pages only and not quite in the same place.
const hanging=(up=10)=>height=>text('0c',height-up)(height);
assert.deepEqual(await generate(height=>height>=1201+20?[[article,text('0f',1210),hanging()]]:[[article,hanging()],[moved,hanging()]]),['1, 332, 26',false,false]);
assert.deepEqual(await generate(height=>height>=1201+20?[[article,text('0f',1210),hanging(11)]]:[[article],[moved,hanging()]]),['1, 332, 26',false,false]);
// In a list with the same text at the same distances, the last row is no such thing.
const rows=count=>Array.from({length:count},(_,row)=>text('0e',214+331*row));
assert.deepEqual(await generate(height=>height>=1201+20?[[...rows(3),text('0e',1207)]]:[rows(3),[text('0e',20)]]),['1, 332, 23',false,false]);
// Neither does a picture as tall as the page, nor a footer at the end of any sheet.
const backdrop=()=>'q 720 0 0 -990 0 1002 cm /X9 Do Q\n';
assert.deepEqual(await generate(height=>height>=1201+20?[[backdrop,article,text('0f',1210)]]:[[article],[moved]]),['1, 332, 26',false,false]);
assert.deepEqual(await generate(height=>height>=1201+20?[[article,hanging()]]:[[article],[text('0c',20)]],{innerBottom:1194}),['1, 332, 21, 41',false,false]);
// Outlines that fit no sheet are not worth a page, content is.
assert.deepEqual(await generate(()=>[[article],[outline]]),['1, 332, 1284, 1 cut',true,false]);
assert.deepEqual(await generate(()=>[[bar],[bar,article]]),['1, 332, 1284',false,true]);
// A blank tail that the range leaves out is no reason for a longer sheet, but
// the content before it is.
const short=text('0a',500);
assert.deepEqual(await generate(()=>[[short],[background],[background]],{exportHeight:600}),['1, 1 cut',true,false]);
assert.deepEqual(await generate(height=>height>=635?[[short],[background]]:[[background],[short]],{exportHeight:600}),['1, 332, 21, 41, 41 cut',true,false]);
// A page for two sheets can take a third one, which has to draw something of its own.
currentDom={width:960,height:20000};contentHeight=20000;draw=()=>[[bar,article],[bar,article],[background,bar]];printNumber=0;
const twoSheets={width:960,height:20000,captureMode:'full-page',diagnostics:{prepared:{}}};
let long=await generator.generatePdf(1,twoSheets);
assert.deepEqual(long.diagnostics.attempts.map(({pageRanges,pageCount})=>[pageRanges,pageCount]),[[undefined,3],['1-2',2]]);
assert.equal(long.optimizeLastPage,false);
draw=()=>[[bar,article],[bar,article],[bar,moved]];
long=await generator.generatePdf(1,twoSheets);
assert.equal(long.diagnostics.attempts.length,1);assert.equal(long.optimizeLastPage,true);
contentHeight=1200;detached=1;
currentDom={width:960,height:1600};
const beforeRejectedPrint=printNumber;
await assert.rejects(generator.generatePdf(1,{width:960,height:1200,captureMode:'full-page',diagnostics:{prepared:{}}}),/errorLayoutChanged/);
assert.equal(printNumber,beforeRejectedPrint,'changed DOM must be rejected before printing');
assert.equal(detached,2,'layout rejection must detach');
currentDom={width:960,height:1200};
// Chrome sizes the viewport in unzoomed pixels, the page measures zoomed ones.
zoom=1.5;printNumber=0;draw=()=>printNumber>1?[[article]]:[[bar],[article]];
const zoomed=await generator.generatePdf(1,{width:960,height:1200,captureMode:'full-page',diagnostics:{prepared:{},viewport:{width:960,height:800}}},{pinViewportSizes:async()=>1});
assert.equal(zoomed.diagnostics.pinnedViewportSizes,1);
assert.deepEqual(overrides.map(({width,height})=>[width,height]),[[1440,2100]]);
// A frame of another site is prepared before the page is printed and gets its own
// state back. One that never answers holds nothing up for long, and one that is
// gone does no harm.
zoom=1;draw=()=>[[article]];printNumber=0;
const frameCalls=[],answer=chrome.debugger.sendCommand;let announce;
Object.defineProperty(globalThis,'navigator',{value:{userAgent:'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36'},configurable:true});
chrome.debugger.onEvent={addListener:listener=>{announce=listener},removeListener:()=>{announce=undefined}};
chrome.debugger.sendCommand=async(target,method,params)=>{
  const {sessionId}=target;
  if(method==='Target.setAutoAttach'&&!sessionId)for(const id of ['silent','gone','comments'])announce({tabId:1},'Target.attachedToTarget',{sessionId:id});
  if(sessionId==='silent')return new Promise(()=>{});
  if(sessionId==='gone')throw Error('Session with given id not found.');
  if(sessionId)frameCalls.push([method.split('.')[1],printNumber,params.features?.[0].value]);
  if(method==='Page.getFrameTree')return {frameTree:{frame:{id:'frame'}}};
  if(method==='Page.createIsolatedWorld')return {executionContextId:7};
  if(method==='Runtime.evaluate')return {result:{value:true}};
  return answer(target,method,params);
};
const framesStartedAt=performance.now();
const framed=await generator.generatePdf(1,{width:960,height:1200,captureMode:'full-page',diagnostics:{prepared:{}}});
assert.deepEqual(frameCalls,[['getFrameTree',0,undefined],['evaluate',0,undefined],['setAutoAttach',0,undefined],['setEmulatedMedia',0,'dark'],['createIsolatedWorld',0,undefined],['evaluate',0,undefined],['evaluate',1,undefined]]);
assert.equal(framed.diagnostics.preparedFrames,1);assert.equal(announce,undefined);
assert.ok(performance.now()-framesStartedAt<900,'a silent frame must not hold up the export');
console.info=info;
const wrapper=await load('export * from "./src/preview/last-page-optimizer.ts";');
chrome.runtime={getURL:path=>'extension:'+path};
let workers=[];
globalThis.Worker=class{constructor(){this.terminated=false;workers.push(this);}postMessage(value){this.task=value;}terminate(){this.terminated=true;}};
const bytes=new Uint8Array([1,2,3]);
const old=wrapper.optimizeLastPageHeight(bytes,{timeoutMs:10});
const stale=workers[0];const callback=stale.onmessage;
assert.equal((await old).reason,'optimization-deadline');assert.equal(stale.terminated,true);
const next=wrapper.optimizeLastPageHeight(bytes);
callback({data:{taskId:stale.task.taskId,result:{pdf:new Uint8Array([9]),status:'optimized',reason:'stale'}}});
const current=workers[1];current.onmessage({data:{taskId:current.task.taskId,result:{pdf:bytes,status:'unchanged',reason:'current'}}});
assert.equal((await next).reason,'current');assert.equal(current.terminated,true);
const sample=await mkdtemp(path.join(tmpdir(),'swp-package-scan-'));
try {
 await writeFile(path.join(sample,'manifest.json'),JSON.stringify({manifest_version:3,version:'0.5.3'}));
 await writeFile(path.join(sample,'runtime.js'),'throw new Error("PDFNodeStream only supports file:// URLs.")');await validateDist(sample);
 await writeFile(path.join(sample,'runtime.js'),'const resource="file:///private/test.txt"');await assert.rejects(validateDist(sample),/file URL/);
 await writeFile(path.join(sample,'runtime.js'),'const resource="file://example.test/path"');await assert.rejects(validateDist(sample),/file URL/);
 await writeFile(path.join(sample,'runtime.js'),'const ready=true;');await validateDist(sample);
 // Scripts injected into the same page need their own scope.
 await mkdir(path.join(sample,'editor'));
 await writeFile(path.join(sample,'editor/editor.js'),'var a=1;');await assert.rejects(validateDist(sample),/without a function scope/);
 await writeFile(path.join(sample,'editor/editor.js'),'"use strict";(()=>{var a=1})();');await validateDist(sample);
 // The archive must hold exactly the build it was made from.
 const zip=await createZip(sample);await validateZip(zip,sample);
 await writeFile(path.join(sample,'runtime.js'),'const ready=false;');await assert.rejects(validateZip(zip,sample),/differs from dist/);
 await writeFile(path.join(sample,'extra.js'),'');await assert.rejects(validateZip(zip,sample),/Missing: extra.js/);
 await writeFile(path.join(sample,'manifest.json'),JSON.stringify({manifest_version:3,version:'0.5.3',background:{service_worker:'worker.js'}}));
 await assert.rejects(validateDist(sample),/missing file: worker.js/);
} finally {await rm(sample,{recursive:true,force:true});}
console.log('Settings/compatibility tests: OK (storage, locale resources, stale reads, stream API simulation, maximum-height single-page branch, old-worker isolation)');
