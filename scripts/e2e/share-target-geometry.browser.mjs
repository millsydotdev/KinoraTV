import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {access,readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import path from 'node:path'
const {preview}=await import(pathToFileURL(path.resolve('node_modules/vite/dist/node/index.js')))

const root=process.cwd()
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
const shareFormat=process.env.KINORA_039_SHARE_FORMAT
assert.ok(!shareFormat||['baseline','candidate'].includes(shareFormat))
const widthOnly=Number(process.env.KINORA_155_WIDTH)
assert.ok([1440,390].includes(widthOnly))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root,'dist/index.html'))
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address=server.httpServer.address()
assert.ok(address && typeof address!=='string')
const base='http://127.0.0.1:'+address.port
let browser
try{
 const compiled=await fetch(base+'/movies/sintel');
 assert.ok(compiled.ok);
 assert.deepEqual(Buffer.from(await compiled.arrayBuffer()),await readFile(path.join(root,'dist/index.html')));
 browser=await chromium.launch({headless:true,args:bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]].filter(([w])=>w===widthOnly)){
 const c=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block'})
 try{
 await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
 const page=await c.newPage(); page.setDefaultTimeout(8500)
 await page.addInitScript(()=>{
   if(localStorage.getItem('qa155-seed'))return
   localStorage.setItem('qa155-seed','1')
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
 })
 await page.goto(base+'/movies/sintel',{waitUntil:'domcontentloaded'})
 const title=page.getByRole('heading',{name:'Sintel',exact:true})
 await title.waitFor()
 const result=await shareGeometry(page,await title.innerText(),touch)
 console.log(JSON.stringify({sha,width,touch,...result}))
 } finally {await c.close()}
 }
}finally{try {await browser?.close()} finally {await server.close()}}


async function shareGeometry(page,title,touch) {
 const opener=page.getByRole('button',{name:'Share '+title,exact:true});
 const hit=l=>touch?l.tap():l.press('Enter');
 await hit(opener);
 const dialog=page.getByRole('dialog',{name:'Share '+title,exact:true});
 const close=dialog.getByRole('button',{name:'Close share dialog',exact:true});
 const web=dialog.getByRole('button',{name:'Web (https)',exact:true});
 const app=dialog.getByRole('button',{name:'App (kinora://)',exact:true});
 const input=dialog.getByRole('textbox',{name:'Kinora share URL',exact:true});
 await dialog.waitFor();
 const read=l=>l.evaluate(e=>{
  const b=e.getBoundingClientRect(),outer=e.closest('dialog').getBoundingClientRect();
  return {w:b.width,h:b.height,inDialog:b.left>=outer.left-1&&b.right<=outer.right+1,radius:getComputedStyle(e).borderRadius};
 });
 const closeBox=await read(close),webBox=await read(web),appBox=await read(app);
 assert.ok(closeBox.inDialog&&webBox.inDialog&&appBox.inDialog);
 if(touch&&process.env.KINORA_155_SMALL_RED==='1')assert.ok([closeBox,webBox,appBox].some(x=>x.w<44||x.h<44));
 else if(touch)assert.ok([closeBox,webBox,appBox].every(x=>x.w>=43.99&&x.h>=43.99));
 assert.match(await input.inputValue(),/^https:/);
 if(shareFormat){
  const type=shareFormat==='candidate'?'group':'radiogroup';
  const group=dialog.getByRole(type,{name:'Link format',exact:true});
  assert.equal(await group.count(),1);
  assert.equal(await group.getByRole('radio').count(),0);
  assert.equal(await web.getAttribute('aria-pressed'),shareFormat==='candidate'?'true':null);
  assert.equal(await app.getAttribute('aria-pressed'),shareFormat==='candidate'?'false':null);
 }
 await hit(app);
 assert.match(await input.inputValue(),/^kinora:/);
 if(shareFormat){
  assert.equal(await web.getAttribute('aria-pressed'),shareFormat==='candidate'?'false':null);
  assert.equal(await app.getAttribute('aria-pressed'),shareFormat==='candidate'?'true':null);
 }
 await hit(web);
 assert.match(await input.inputValue(),/^https:/);
 await hit(close);
 await dialog.waitFor({state:'hidden'});
 if(shareFormat&&!touch)assert.ok(await opener.evaluate(el=>document.activeElement===el));
 return {closeBox,webBox,appBox,shareFormat:shareFormat??null};
}
