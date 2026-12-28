import {spawn} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import {createServer} from 'node:http';
import path from 'node:path';
const root=process.cwd();
// Pages for the flows at the end of this test.
const page=(title,body)=>`<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{margin:0;font:16px sans-serif}.box{height:80px;margin-bottom:10px;background:#dde}</style>${body}`;
const pages={
 // Long enough to switch tabs or to close and reopen the popup while it is saved.
 '/long':page('Long','<div style="height:130000px">LONG</div>'),
 '/other':page('Other','OTHER'),
 // Never settles, so that saving it fails.
 '/changing':page('Changing','<div id="grow">CHANGING</div><script>let height=2000;setInterval(()=>{height+=40;grow.style.height=height+"px"},50)</script>'),
 // Styles are written the way Chrome writes them back, so that the markup before
 // and after an export can be compared.
 '/edit':page('Edit',`<style>#ruled{display:block!important}</style><div style="height:140px">BELOW THE TOOLBAR</div>
  <div class="box" id="plain">PLAIN</div><div class="box" id="inline" style="display: block !important;">INLINE</div><div class="box" id="ruled">RULED</div>
  <div id="shadow"></div><iframe id="frame" style="display: block; border: 0px; width: 600px; height: 80px; margin-bottom: 10px;" srcdoc="FRAME"></iframe><div style="height:900px">KEPT</div>
  <script>shadow.attachShadow({mode:"open"}).innerHTML='<div id="inner" style="height: 80px; margin-bottom: 10px;">INNER</div>'</script>`),
 // A closed shadow tree and a constructed sheet: only an extension can read both.
 '/closed':page('Closed',`<div id="host"></div><div class="tall">TALL</div><div style="height:1200px">END</div><script>
  host.attachShadow({mode:"closed"}).innerHTML='<style>div{height:100vh}</style><div>HERO</div>';customElements.define("closed-part",class extends HTMLElement{constructor(){super();this.attachShadow({mode:"closed"}).innerHTML='<style>div{height:100vh}</style><div>PART</div>'}});
  host.replaceWith(document.createElement("closed-part"));const sheet=new CSSStyleSheet();sheet.replaceSync(".tall{height:50vh}");document.adoptedStyleSheets=[sheet]</script>`),
 // Another host name is another site, whose frame runs in a process of its own.
 '/frames':page('Frames','<script>document.write(`<iframe src="${location.origin.replace("127.0.0.1","localhost")}/comments"></iframe>`)</script>END'),
 '/comments':page('Comments','COMMENTS'),
 '/manager':page('Manager','<p id="first">FIRST</p><p id="second">SECOND</p><div style="height:2500px"></div>END')
};
// Another extension that puts frames of its own into the last page: between its
// elements, into a closed shadow tree, again as soon as it is gone, and whenever
// the page is scrolled or printed.
const manager={
 'manifest.json':JSON.stringify({manifest_version:3,name:'Manager',version:'1',content_scripts:[{matches:['http://127.0.0.1/manager'],js:['content.js']}],web_accessible_resources:[{resources:['frame.html'],matches:['http://127.0.0.1/*']}]}),
 'frame.html':'MANAGER',
 'content.js':`const add=(parent,name,next=null)=>{const frame=document.createElement('iframe');frame.id=name;frame.src=chrome.runtime.getURL('frame.html')+'?'+name;parent.insertBefore(frame,next)};
  const keep=name=>{if(!document.getElementById(name))add(document.body,name)};
  add(document.body,'menu',document.getElementById('second'));
  add(document.body.appendChild(document.createElement('div')).attachShadow({mode:'closed'}),'closed');
  keep('bar');new MutationObserver(()=>keep('bar')).observe(document.body,{childList:true});addEventListener('scroll',()=>keep('late'));addEventListener('beforeprint',()=>keep('print'));`
};
const server=createServer((request,response)=>{response.setHeader('content-type','text/html; charset=utf-8');response.end(pages[request.url]??'<!doctype html><meta charset="utf-8"><title>Controlled 中文</title><style>html,body{margin:0;width:960px;height:100%}main{height:19500px;display:flex;flex-direction:column;justify-content:space-between}</style><main><p>START 中文</p><a href="https://example.com/end">END 最后一行</a></main>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const executable=process.env.CHROME_PATH??(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'google-chrome');
const profile=await mkdtemp(path.join(os.tmpdir(),'swp-pipe-'));
const processChrome=spawn(executable,['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-pipe','--enable-unsafe-extension-debugging',`--user-data-dir=${profile}`],{stdio:['ignore','ignore','pipe','pipe','pipe']});
let id=0,pending=new Map(),buffer='';const events=[];
processChrome.stderr.on('data',()=>{});
processChrome.stdio[4].on('data',chunk=>{buffer+=chunk.toString();while(buffer.includes('\0')){const offset=buffer.indexOf('\0');const packet=buffer.slice(0,offset);buffer=buffer.slice(offset+1);if(!packet)continue;const value=JSON.parse(packet);if(value.method)events.push(value);const item=pending.get(value.id);if(item){pending.delete(value.id);if(value.error)item.reject(Error(value.error.message));else item.resolve(value.result);}}});
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const key=++id;pending.set(key,{resolve,reject});processChrome.stdio[3].write(JSON.stringify({id:key,method,params,...(sessionId?{sessionId}:{})})+'\0');});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
try{
 console.log('Version',await send('Browser.getVersion'));
 const extension=await send('Extensions.loadUnpacked',{path:path.join(root,'dist')});console.log('Loaded',extension);
 const created=await send('Target.createTarget',{url:`chrome-extension://${extension.id}/popup/popup.html`});
 const attached=await send('Target.attachToTarget',{targetId:created.targetId,flatten:true});const session=attached.sessionId;
 await wait(500);
 const evaluate=async expression=>{const value=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},session);if(value.exceptionDetails)throw Error(value.exceptionDetails.exception?.description);return value.result.value;};
 console.log('Popup',await evaluate("({version:chrome.runtime.getManifest().version,storage:!!chrome.storage.local,title:document.title})"));
 // Chrome chooses the manifest name. Changing the extension's UI language must
 // leave both that name and the English brand in the toolbar and popup alone.
 const verifyNames = async () => {
   const brand = 'Save Web as PDF';
   const name = chrome.i18n.getMessage('storeName');
   const check = async () => {
     if (!name || chrome.runtime.getManifest().name !== name || await chrome.action.getTitle({}) !== brand ||
         document.title !== brand || document.querySelector('h1').textContent !== brand) {
       throw Error('Incorrect extension name or brand for ' + document.documentElement.lang);
     }
   };
   await check();
   document.getElementById('settings-open').click();
   const select = document.getElementById('language');
   const locales = Array.from(select.options, option => option.value).filter(code => code !== 'auto');
   if (locales.length !== 52) throw Error('Missing languages');
   for (const locale of locales) {
     select.value = locale;
     select.dispatchEvent(new Event('change'));
     const ready = () => !select.disabled && document.documentElement.lang === locale.replace('_', '-');
     for (let i = 0; !ready() && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
     if (!ready() || select.value !== locale) throw Error('Could not switch to ' + locale);
     await check();
   }
   document.getElementById('settings-back').click();
   await check();
   return locales.length;
 };
 console.log('Manifest name, toolbar title and popup brand OK, locales:',await evaluate('('+verifyNames+')()'));
 // Decode the installed action assets in Chrome and check the paper, ink and
 // transparent corners after rasterization at common toolbar display scales.
 const verifyToolbar = async () => {
   const icons = chrome.runtime.getManifest().action.default_icon;
   for (const size of [16, 20, 24, 28, 32]) {
     const image = new Image();
     image.src = chrome.runtime.getURL(icons[size === 16 ? 16 : 32]);
     await image.decode();
     const context = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true });
     for (const background of ['#ffffff', '#3c3c3c']) {
       context.fillStyle = background;
       context.fillRect(0, 0, size, size);
       context.drawImage(image, 0, 0, size, size);
       const pixels = context.getImageData(0, 0, size, size).data;
       const red = (x, y) => pixels[4 * (Math.floor(y * size) * size + Math.floor(x * size))];
       if (red(0, 0) !== (background === '#ffffff' ? 255 : 60) || red(0.56, 0.32) < 250 || red(0.28, 0.20) > 90) {
         throw Error('Toolbar icon lost its contrast at ' + size + 'px on ' + background);
       }
     }
   }
 };
 await evaluate('('+verifyToolbar+')()');
 console.log('Toolbar artwork on light and dark backgrounds at 100%, 125%, 150%, 175% and 200% OK');
 console.log('Resources',await evaluate("Promise.all(['fonts/NotoSans-Regular.ttf','preview/optimizer-worker.js'].map(async p=>{const r=await fetch(chrome.runtime.getURL(p));return {path:p,ok:r.ok,bytes:(await r.arrayBuffer()).byteLength}}))"));
 // Chrome's own protocol produces a fixture PDF. Seed only the local handoff DB,
 // then open the unmodified production preview under real extension CSP.
 const fixture=await send('Target.createTarget',{url:origin});
 const source=await send('Target.attachToTarget',{targetId:fixture.targetId,flatten:true});
 await wait(500);
 const printed=await send('Page.printToPDF',{paperWidth:10.01,paperHeight:200,marginTop:0,marginBottom:0,marginLeft:0,marginRight:0,printBackground:true},source.sessionId);
 await evaluate(`(async()=>{
   await chrome.storage.local.set({'settings-v1':{language:'zh_CN',header:'none',footer:'none'}});
   const req=indexedDB.open('save-web-as-pdf',1);req.onupgradeneeded=()=>req.result.createObjectStore('pdfs',{keyPath:'id'});
   const db=await new Promise((r,j)=>{req.onsuccess=()=>r(req.result);req.onerror=()=>j(req.error)});
   const tx=db.transaction('pdfs','readwrite');tx.objectStore('pdfs').put({id:'native-smoke',blob:new Blob([Uint8Array.from(atob(${JSON.stringify(printed.data)}),c=>c.charCodeAt(0))],{type:'application/pdf'}),metadata:{title:'中文',filename:'中文.pdf',url:'https://example.com/article',hostname:'example.com'},createdAt:Date.now()});await new Promise((r,j)=>{tx.oncomplete=r;tx.onerror=j});db.close();return true;
 })()`);
 await send('Page.navigate',{url:`chrome-extension://${extension.id}/preview/preview.html?id=native-smoke`},session);
 let result;
 for(let attempt=0;attempt<100;attempt++){await wait(250);result=await evaluate("({ready:!document.getElementById('download')?.disabled,status:document.getElementById('status')?.textContent,src:document.getElementById('preview')?.src,label:document.getElementById('download')?.textContent})");if(result.ready&&result.src?.startsWith('blob:'))break;}
 if(!result.ready||!result.src?.startsWith('blob:chrome-extension:'))throw Error(JSON.stringify(result));
 if (!await evaluate("document.querySelector('h1').textContent === 'Save Web as PDF' && document.title.includes('Save Web as PDF')")) throw Error('Preview brand changed');
 console.log('Native extension CSP/preview worker OK',result);
 const output=await evaluate("(async()=>{const bytes=new Uint8Array(await(await fetch(document.getElementById('preview').src)).arrayBuffer());let str='';for(let n=0;n<bytes.length;n+=8192)str+=String.fromCharCode(...bytes.subarray(n,n+8192));return btoa(str)})()");
 if(process.env.PDF_TEST_OUTPUT_DIRECTORY)await writeFile(path.join(process.env.PDF_TEST_OUTPUT_DIRECTORY,'native-preview.pdf'),Buffer.from(output,'base64'));

 await evaluate("chrome.storage.local.set({'settings-v1':{language:'zh_CN',header:'url-time',footer:'url-time'}})");
 // Activate the real toolbar action, granting activeTab to this local fixture.
 await send('Page.bringToFront',{},source.sessionId);
 const tabs=await send('Target.getTargets',{filter:[{type:'tab'}]});
 const fixtureTab=tabs.targetInfos.find(target=>target.url===origin+'/');
 if(!fixtureTab)throw Error('Fixture tab target missing');
 await send('Extensions.triggerAction',{id:extension.id,targetId:fixtureTab.targetId});await wait(300);
 let targets=await send('Target.getTargets');
 const popup=targets.targetInfos.find(target=>target.url.endsWith('/popup/popup.html')&&target.targetId!==created.targetId);
 if(!popup)throw Error('Toolbar popup did not open');
 const popupSession=await send('Target.attachToTarget',{targetId:popup.targetId,flatten:true});
 const readyPopup=async sessionId=>{for(let attempt=0;attempt<40;attempt++){const ready=await send('Runtime.evaluate',{expression:"document.getElementById('language')?.disabled===false&&document.readyState==='complete'",returnByValue:true},sessionId);if(ready.result.value){await wait(30);return;}await wait(100);}throw Error('Popup initialization timed out');};
 await readyPopup(popupSession.sessionId);
 await send('Runtime.evaluate',{expression:"document.getElementById('save').click()"},popupSession.sessionId);
 let exported;
 for(let attempt=0;attempt<120;attempt++){
   await wait(250);targets=await send('Target.getTargets');
   exported=targets.targetInfos.find(target=>target.url.includes('/preview/preview.html?id=')&&!target.url.endsWith('native-smoke'));
   if(exported)break;
 }
 if(!exported){const failure=await send('Runtime.evaluate',{expression:"document.getElementById('status').textContent",returnByValue:true},popupSession.sessionId);throw Error('Full-save preview missing: '+failure.result.value);}
 const exportedSession=await send('Target.attachToTarget',{targetId:exported.targetId,flatten:true});
 let exportedState;
 for(let attempt=0;attempt<100;attempt++){
   await wait(250);const state=await send('Runtime.evaluate',{expression:"({ready:!document.getElementById('download')?.disabled,source:document.getElementById('source')?.textContent,filename:document.getElementById('filename')?.value,src:document.getElementById('preview')?.src})",returnByValue:true},exportedSession.sessionId);exportedState=state.result.value;if(exportedState?.ready&&exportedState.src?.startsWith('blob:'))break;
 }
 if(!exportedState?.ready||!exportedState.filename.includes('Controlled 中文'))throw Error(JSON.stringify(exportedState));
 await wait(500);
 const clean=await send('Runtime.evaluate',{expression:"({nodes:document.documentElement.children.length,fonts:[...document.fonts].filter(f=>f.family.startsWith('SWP_Metadata')).length,rootHeight:document.documentElement.style.height,bodyHeight:document.body.style.height})",returnByValue:true},source.sessionId);
 if(clean.result.value.rootHeight||clean.result.value.bodyHeight)throw Error('Temporary root/body sizing leaked');
 if(clean.result.value.fonts!==0)throw Error('Temporary fonts leaked');
 console.log('Installed full-save pipeline OK',exportedState.filename,clean.result.value);

 await send('Page.bringToFront',{},source.sessionId);
 await send('Extensions.triggerAction',{id:extension.id,targetId:fixtureTab.targetId});await wait(300);
 targets=await send('Target.getTargets');
 const editorPopup=targets.targetInfos.find(target=>target.url.endsWith('/popup/popup.html')&&target.targetId!==created.targetId);
 const editorPopupSession=await send('Target.attachToTarget',{targetId:editorPopup.targetId,flatten:true});
 await readyPopup(editorPopupSession.sessionId);
 await send('Runtime.evaluate',{expression:"document.getElementById('edit').click()"},editorPopupSession.sessionId);await wait(500);
 const editorNode=async id=>{
   const tree=await send('DOM.getDocument',{depth:-1,pierce:true},source.sessionId);
   const search=node=>{if(node.attributes?.some((value,index)=>value==='id'&&node.attributes[index+1]===id))return node;for(const child of [...(node.children??[]),...(node.shadowRoots??[])]){const match=search(child);if(match)return match;}};
   const node=search(tree.root);if(!node)throw Error('Editor node missing: '+id);
   return (await send('DOM.resolveNode',{nodeId:node.nodeId},source.sessionId)).object.objectId;
 };
 const clickEditor=async id=>await send('Runtime.callFunctionOn',{objectId:await editorNode(id),functionDeclaration:'function(){this.click()}'},source.sessionId);
 for(let attempt=0;attempt<40;attempt++){const ready=await send('Runtime.evaluate',{expression:"!!document.getElementById('__swp_editor_host__')",returnByValue:true},source.sessionId);if(ready.result.value)break;await wait(100);}
 await clickEditor('got-it');
 await evaluate("chrome.storage.local.set({'settings-v1':{language:'en',header:'url-time',footer:'url-time'}})");await wait(100);
 const undo=await send('Runtime.callFunctionOn',{objectId:await editorNode('undo'),functionDeclaration:'function(){return this.textContent}',returnByValue:true},source.sessionId);
 if(undo.result.value!=='Undo')throw Error('Closed editor failed immediate language update');
 await clickEditor('save');
 let edited;
 for(let attempt=0;attempt<120;attempt++){
   await wait(250);targets=await send('Target.getTargets');edited=targets.targetInfos.find(target=>target.url.includes('/preview/preview.html?id=')&&!target.url.endsWith('native-smoke')&&target.targetId!==exported.targetId);if(edited)break;
 }
 if(!edited)throw Error('Edit-save preview missing');
 const editedSession=await send('Target.attachToTarget',{targetId:edited.targetId,flatten:true});
 let editedState;
 for(let attempt=0;attempt<100;attempt++){
   await wait(250);const state=await send('Runtime.evaluate',{expression:"({ready:!document.getElementById('download')?.disabled,label:document.getElementById('download')?.textContent,src:document.getElementById('preview')?.src})",returnByValue:true},editedSession.sessionId);editedState=state.result.value;if(editedState?.ready&&editedState.src?.startsWith('blob:'))break;
 }
 if(!editedState?.ready||editedState.label!=='Download PDF')throw Error(JSON.stringify(editedState));
 // Cleanup of the source tab finishes after the preview opens; slower machines
 // (CI runners) need more than a fixed half second.
 let editorClean;
 for(let attempt=0;attempt<40;attempt++){
   await wait(250);
   editorClean=await send('Runtime.evaluate',{expression:"({editor:!!document.getElementById('__swp_editor_host__')||!!document.getElementById('__swp_removal_style__'),fonts:[...document.fonts].filter(f=>f.family.startsWith('SWP_Metadata')).length})",returnByValue:true},source.sessionId);
   if(!editorClean.result.value.editor&&!editorClean.result.value.fonts)break;
 }
 if(editorClean.result.value.editor||editorClean.result.value.fonts)throw Error('Editor/page resources leaked: '+JSON.stringify(editorClean.result.value));
 console.log('Installed edit-save/language/cleanup OK',editorClean.result.value);

 await send('Page.bringToFront',{},source.sessionId);
 const beforeCancel=(await send('Target.getTargets')).targetInfos.filter(t=>t.url.includes('/preview/preview.html?id=')).map(t=>t.targetId);
 await send('Extensions.triggerAction',{id:extension.id,targetId:fixtureTab.targetId});await wait(300);
 targets=await send('Target.getTargets');
 const cancelPopup=targets.targetInfos.find(t=>t.url.endsWith('/popup/popup.html')&&t.targetId!==created.targetId);
 const cancelSession=await send('Target.attachToTarget',{targetId:cancelPopup.targetId,flatten:true});await readyPopup(cancelSession.sessionId);
 await send('Runtime.evaluate',{expression:"(async()=>{document.getElementById('save').click();await new Promise(r=>setTimeout(r,100));document.getElementById('cancel').click()})()",awaitPromise:true},cancelSession.sessionId);
 await wait(1500);
 const afterCancel=(await send('Target.getTargets')).targetInfos.filter(t=>t.url.includes('/preview/preview.html?id=')).map(t=>t.targetId);
 if(afterCancel.some(id=>!beforeCancel.includes(id)))throw Error('Canceled export opened preview');
 const cancelState=await send('Runtime.evaluate',{expression:"({message:document.getElementById('status').textContent,enabled:!document.getElementById('save').disabled})",returnByValue:true},cancelSession.sessionId);
 if(!cancelState.result.value.enabled||!cancelState.result.value.message.toLowerCase().includes('cancel'))throw Error(JSON.stringify(cancelState.result.value));
 console.log('Installed active export cancel: no preview, controls restored OK');
 await runFlows();
 console.log('Installed extension runtime tests: OK (actual CSP, storage, resources, production preview, popup and editor flows)');

 // Flows that depend on tabs, the toolbar popup and the editor working together.
 async function runFlows() {
   const evaluateIn = async (sessionId, expression) => {
     const value = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
     if (value.exceptionDetails) throw Error(value.exceptionDetails.exception?.description ?? value.exceptionDetails.text);
     return value.result.value;
   };
   const until = async (what, check, timeoutMs = 20_000) => {
     for (const end = Date.now() + timeoutMs; Date.now() < end; await wait(100)) {
       const value = await check();
       if (value) return value;
     }
     throw Error(`Timed out: ${what}`);
   };
   const expect = (condition, message, details) => { if (!condition) throw Error(`${message}: ${JSON.stringify(details)}`); };
   const targetsWith = async part => (await send('Target.getTargets')).targetInfos.filter(target => target.url.includes(part));
   const previews = async () => (await targetsWith('/preview/preview.html?id=')).map(target => target.targetId);
   const newPreview = async (before, what) => until(what, async () => (await previews()).find(target => !before.includes(target)));
   const attach = async targetId => (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
   const openPage = async pathname => {
     const { targetId } = await send('Target.createTarget', { url: origin + pathname });
     const sessionId = await attach(targetId);
     await send('Page.enable', {}, sessionId);
     await until(pathname, () => evaluateIn(sessionId, "document.readyState==='complete'").catch(() => false));
     const tabs = await send('Target.getTargets', { filter: [{ type: 'tab' }] });
     return { targetId, sessionId, tab: tabs.targetInfos.find(target => target.url === origin + pathname).targetId };
   };
   const openPopup = async page => {
     await send('Page.bringToFront', {}, page.sessionId);
     const before = (await targetsWith('/popup/popup.html')).map(target => target.targetId);
     await send('Extensions.triggerAction', { id: extension.id, targetId: page.tab });
     const target = await until('toolbar popup', async () => (await targetsWith('/popup/popup.html')).find(target => !before.includes(target.targetId)));
     const sessionId = await attach(target.targetId);
     await readyPopup(sessionId);
     return {
       click: id => evaluateIn(sessionId, `document.getElementById('${id}').click()`),
       close: () => send('Target.closeTarget', { targetId: target.targetId }),
       state: () => evaluateIn(sessionId, "({ text: document.getElementById('status').textContent, running: !document.getElementById('cancel').hidden, canSave: !document.getElementById('save').disabled })"),
       tabId: () => evaluateIn(sessionId, 'chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => tab.id)')
     };
   };

   {
     const before = await previews();
     const long = await openPage('/long'), other = await openPage('/other');
     await (await openPopup(long)).click('save');
     await wait(300);
     await send('Target.activateTarget', { targetId: other.targetId });
     await newPreview(before, 'export of a tab in the background');
     console.log('Export continues in a background tab OK');
   }
   {
     // Reopened, the popup shows the running export and can cancel it.
     const before = await previews();
     const long = await openPage('/long');
     const first = await openPopup(long);
     await first.click('save');
     await wait(500);
     await first.close();
     const second = await openPopup(long);
     const running = await until('running export in the reopened popup', async () => { const state = await second.state(); return state.running && state; });
     expect(!running.canSave && running.text, 'Reopened popup must show the running export', running);
     await second.click('cancel');
     const canceled = await until('cancel from the reopened popup', async () => { const state = await second.state(); return state.canSave && state; });
     expect(canceled.text.toLowerCase().includes('cancel'), 'Reopened popup must confirm the cancel', canceled);
     await second.close();
     expect((await previews()).length === before.length, 'A canceled export must not open a preview', before);
     console.log('Reopened popup shows and cancels the running export OK');
   }
   {
     // Chrome's debugging bar has a Cancel button of its own. It ends the debugger
     // session, which headless Chrome shows no bar for, so the test does that.
     const before = await previews();
     const [worker] = await targetsWith('/background/service-worker.js'), workerSession = await attach(worker.targetId);
     await evaluateIn(workerSession, `{
       const event = chrome.debugger.onDetach, add = event.addListener;
       event.addListener = listener => { globalThis.endSession = listener; add.call(event, listener); };
     }`);
     const long = await openPage('/long');
     const popup = await openPopup(long), tabId = await popup.tabId();
     await popup.click('save');
     await wait(500);
     await evaluateIn(workerSession, `chrome.debugger.detach({ tabId: ${tabId} }).then(() => globalThis.endSession?.({ tabId: ${tabId} }, 'canceled_by_user'))`);
     const canceled = await until('cancel from the debugging bar', async () => { const state = await popup.state(); return state.canSave && state; }, 3_000);
     expect(canceled.text.toLowerCase().includes('cancel'), 'The popup must say that the export was canceled', canceled);
     await popup.close();
     const left = await evaluateIn(long.sessionId, "({ scroll: scrollY, styles: document.querySelectorAll('[data-swp-preparation]').length })");
     expect((await previews()).length === before.length && left.scroll === 0 && left.styles === 0, 'The canceled export must leave no preview and no trace', left);
     expect(await evaluate(`chrome.action.getBadgeText({ tabId: ${tabId} })`) === '', 'A cancel is not a failure to report', '');
     console.log("Cancel in Chrome's debugging bar stops the export OK");
   }
   {
     // A failure that nobody saw waits behind a badge on the toolbar icon.
     const changing = await openPage('/changing');
     const first = await openPopup(changing), tabId = await first.tabId();
     await first.click('save');
     await wait(300);
     await first.close();
     const badge = () => evaluate(`chrome.action.getBadgeText({ tabId: ${tabId} })`);
     await until('badge after a failure', async () => await badge() === '!');
     const second = await openPopup(changing);
     const shown = await until('kept failure', async () => { const state = await second.state(); return state.text && state; });
     expect(shown.canSave && !shown.running, 'The kept failure must leave the popup usable', shown);
     expect(await badge() === '', 'The badge must disappear once the failure was shown', await badge());
     await second.close();
     console.log('Unseen failure is kept for the next popup OK');
   }
   {
     const before = await previews();
     const edit = await openPage('/edit');
     const editor = async (id, action) => {
       const { root } = await send('DOM.getDocument', { depth: -1, pierce: true }, edit.sessionId);
       const find = node => {
         const attributes = node.attributes ?? [];
         if (attributes.some((value, index) => index % 2 === 0 && value === 'id' && attributes[index + 1] === id)) return node;
         for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) { const match = find(child); if (match) return match; }
         return undefined;
       };
       const node = find(root);
       if (!node) return undefined;
       const { object } = await send('DOM.resolveNode', { nodeId: node.nodeId }, edit.sessionId);
       return (await send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: action, returnByValue: true }, edit.sessionId)).result.value;
     };
     const click = id => editor(id, 'function(){ this.click(); }');
     const hidden = () => evaluateIn(edit.sessionId, `[...['plain', 'inline', 'ruled', 'frame'].map(id => document.getElementById(id)), document.getElementById('shadow').shadowRoot.getElementById('inner')].filter(element => getComputedStyle(element).display === 'none').length`);
     const markup = () => evaluateIn(edit.sessionId, "document.documentElement.outerHTML + document.getElementById('shadow').shadowRoot.innerHTML");
     const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, edit.sessionId);
     const original = await markup();
     await (await openPopup(edit)).click('edit');
     await until('editor', () => editor('got-it', 'function(){ return true; }'));
     await click('got-it');
     // Each removal moves the next element up to the same place.
     for (let removed = 1; removed <= 5; removed++) {
       await mouse('mouseMoved', 300, 700); await wait(50);
       await mouse('mouseMoved', 300, 180); await wait(50);
       await mouse('mousePressed', 300, 180); await mouse('mouseReleased', 300, 180); await wait(50);
       expect(await hidden() === removed, 'Every kind of element must be removable', { removed, hidden: await hidden() });
     }
     for (let step = 0; step < 5; step++) await click('undo');
     expect(await hidden() === 0, 'Undo must bring everything back', await hidden());
     for (let step = 0; step < 5; step++) await click('redo');
     expect(await hidden() === 5, 'Redo must remove everything again', await hidden());

     // Escape cancels the export and leaves the editor as it was.
     await evaluateIn(edit.sessionId, "document.body.insertAdjacentHTML('beforeend', '<div id=\"filler\" style=\"height:120000px\"></div>')");
     await click('save'); await wait(500);
     for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, edit.sessionId);
     const saveLabel = () => editor('save', "function(){ return this.getRootNode().host.style.visibility + this.textContent; }");
     await until('editor after a cancel', async () => await saveLabel() === 'Save PDF');
     expect(await hidden() === 5, 'A canceled export must keep the removals', await hidden());

     // So does a failed one, which reports why.
     await evaluateIn(edit.sessionId, "const element = document.getElementById('filler'); let height = 2000; globalThis.growing = setInterval(() => { height += 40; element.style.height = `${height}px`; }, 50)");
     await click('save');
     await until('message about the failure', async () => events.find(event => event.method === 'Page.javascriptDialogOpening' && event.sessionId === edit.sessionId));
     await send('Page.handleJavaScriptDialog', { accept: true }, edit.sessionId);
     await until('editor after a failure', async () => await saveLabel() === 'Save PDF');
     expect(await hidden() === 5, 'A failed export must keep the removals', await hidden());

     await evaluateIn(edit.sessionId, "clearInterval(growing); document.getElementById('filler').remove()");
     await click('save');
     await newPreview(before, 'export after a cancel and a failure');
     await until('source page after the export', async () => await markup() === original);
     console.log('Editor removes every kind of element and keeps its work after a cancel or a failure OK');
   }
   // Exports a page. The preview writes figures about the export to its console.
   const exportPage = async page => {
     const before = await previews();
     await (await openPopup(page)).click('save');
     const sessionId = await attach(await newPreview(before, 'export'));
     await send('Runtime.enable', {}, sessionId);
     const report = await until('print diagnostics', () => events.find(event => event.sessionId === sessionId && event.method === 'Runtime.consoleAPICalled' && event.params.args[0]?.value === 'PDF print diagnostics:'));
     const { result } = await send('Runtime.callFunctionOn', { objectId: report.params.args[1].objectId, functionDeclaration: 'function(){ return { prints: this.attempts.length, pinned: this.pinnedViewportSizes, frozen: this.preparation.viewportRulesFrozen, frames: this.preparedFrames }; }', returnByValue: true }, sessionId);
     return { sessionId, figures: result.value };
   };
   {
     const { sessionId, figures } = await exportPage(await openPage('/closed'));
     expect(figures.prints === 1 && figures.pinned === 0 && figures.frozen === 2, 'Viewport lengths in closed trees and constructed sheets must be known before printing', figures);
     console.log('Closed shadow trees and constructed sheets are readable OK', figures);

     // Saving again after a failure clears the old message.
     const save = async writable => {
       await evaluateIn(sessionId, `window.showSaveFilePicker = async () => ({ createWritable: async () => (${writable}) }); document.getElementById('download').click()`);
       await wait(200);
       return evaluateIn(sessionId, "(status => status.hidden ? '' : status.textContent)(document.getElementById('status'))");
     };
     await until('preview', () => evaluateIn(sessionId, "!document.getElementById('download').disabled"));
     expect(await save("{ write: async () => { throw Error('disk full'); }, abort: async () => {} }"), 'A failed save must be reported', '');
     const message = await save('{ write: async blob => { globalThis.saved = blob; }, close: async () => {} }');
     const saved = await evaluateIn(sessionId, 'saved.slice(0, 5).text().then(start => ({ start, type: saved.type }))');
     expect(message === '' && saved.start === '%PDF-' && saved.type === 'application/pdf', 'A successful save must clear the message', { message, saved });
     console.log('Preview saves again after a failure OK');
   }
   {
     const page = await openPage('/frames');
     const { figures } = await exportPage(page);
     const [comments] = await targetsWith('/comments');
     const left = await evaluateIn(await attach(comments.targetId), 'document.adoptedStyleSheets.length');
     expect(figures.frames === 1 && left === 0, 'A frame of another site must be prepared, and nothing may be left in it', { figures, left });
     console.log('Frames of other sites are prepared through the debugger OK', figures);
   }
   {
     const directory = await mkdtemp(path.join(os.tmpdir(), 'swp-manager-'));
     try {
       for (const [name, content] of Object.entries(manager)) await writeFile(path.join(directory, name), content);
       await send('Extensions.loadUnpacked', { path: directory });
       const page = await openPage('/manager');
       // Every frame with what comes before it, also in closed trees.
       const frames = async () => {
         const { root } = await send('DOM.getDocument', { depth: -1, pierce: true }, page.sessionId);
         const found = [];
         const visit = (node, previous) => {
           const attributes = node.attributes ?? [];
           if (node.nodeName === 'IFRAME') found.push(`${attributes[attributes.indexOf('id') + 1]} after ${previous?.nodeName}`);
           for (const children of [node.children ?? [], node.shadowRoots ?? []]) children.forEach((child, index) => visit(child, children[index - 1]));
         };
         visit(root);
         return found.join();
       };
       const loaded = async () => (await targetsWith('/frame.html?')).map(({ url }) => url.split('?')[1]).sort().join();
       await until('frames of the other extension', async () => await loaded() === 'bar,closed,menu');
       expect(await frames() === 'menu after P,closed after undefined,bar after DIV', 'The other extension must have its frames in the page', await frames());
       const steps = await evaluateIn(page.sessionId, 'history.length');
       await exportPage(page);
       await until('frames after the export', async () => await loaded() === 'bar,closed,late,menu,print');
       expect(await frames() === 'menu after P,closed after undefined,bar after DIV,late after IFRAME,print after IFRAME', 'Every frame must be back at its place, once', await frames());
       expect(await evaluateIn(page.sessionId, 'history.length') === steps, 'The history of the tab must stay as it was', steps);
       console.log('Pages with frames of another extension can be saved OK', await frames());
     } finally { await rm(directory, { recursive: true, force: true }); }
   }
 }
}finally{processChrome.kill('SIGTERM');await wait(1000);server.close();await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
