import assert from 'node:assert/strict'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {access} from 'node:fs/promises'
import path from 'node:path'
import {preview} from 'vite'

const root=fileURLToPath(new URL('../../',import.meta.url))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root,'dist/index.html'))
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/index.js')))).default
const server=await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address=server.httpServer.address()
assert.ok(address && typeof address!=='string')
const base='http://127.0.0.1:'+address.port
let browser
try{
 browser=await chromium.launch({headless:true,args:bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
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
 const result=await shareBoundary(page,await title.innerText())
 assert.equal(result.reverse,true)
 assert.equal(result.reverseLast,true)
 assert.equal(result.forwardFirst,true)
 assert.equal(result.escapeRestored,true)
 console.log(JSON.stringify({width,touch,...result}))
 } finally {await c.close()}
 }
}finally{try {await browser?.close()} finally {await server.close()}}

async function shareBoundary(page, expectedTitle) {
  const opener = page.getByRole('button', { name:'Share '+expectedTitle, exact:true })
  const modal = page.getByRole('dialog', { name:`Share ${expectedTitle}`, exact:true })
  const close = modal.getByRole('button', { name:'Close share dialog', exact:true })
  const activeIn = () => modal.evaluate(d => d.contains(document.activeElement))
  const isFocused = locator => locator.evaluate(e => e === document.activeElement)
  await opener.focus()
  await page.keyboard.press('Enter')
  await modal.waitFor({ state:'visible' })
  assert.equal(await isFocused(close), true, 'native initial focus')
  const count = await modal.evaluate(d => [...d.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"])')].filter(e=>e.tabIndex>=0 && e.getClientRects().length && getComputedStyle(e).visibility==='visible').length)
  assert.ok(count >= 4)
  await page.keyboard.press('Shift+Tab')
  const reverse = await activeIn()
  const reverseLast = await modal.evaluate(d => {
    const stops = [...d.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"])')].filter(e=>e.tabIndex>=0 && e.getClientRects().length && getComputedStyle(e).visibility==='visible')
    return document.activeElement===stops.at(-1)
  })
  await page.keyboard.press('Tab')
  const forwardFirst = await isFocused(close)
  // Refocus close if baseline dropped focus so the same dismissal comparator can still run.
  if (!forwardFirst) await close.focus()
  await page.keyboard.press('Escape')
  await modal.waitFor({state:'hidden'})
  const escapeRestored = await isFocused(opener)
  await opener.click()
  await modal.waitFor({state:'visible'})
  // Some touch platforms don't focus a tapped opener. Use genuine Enter from the opener for the
  // keyboard contract; pointer close from a keyboard-opened dialog is a separate useful control.
  await close.click()
  await modal.waitFor({state:'hidden'})
  return { count, reverse, reverseLast, forwardFirst, escapeRestored }
}
