#!/usr/bin/env node
// Browser regression on a loopback preview of the built app. No test-only modal.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const modules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(modules,'playwright-core/index.mjs')))
const cloud = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(modules,'@sparticuz/chromium/build/index.js')))).default
const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const browser = await chromium.launch({headless:true,args:cloud?.args,executablePath:process.env.KINORA_CHROMIUM ?? await cloud.executablePath()})
try {
 const context = await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'})
 const page = await context.newPage()
 page.setDefaultTimeout(12000)
 await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort())
 await page.addInitScript(()=>{
   if (localStorage.getItem('kinora.version.v1')) return
   localStorage.setItem('kinora.version.v1','0.6.2')
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
 })
 await page.goto(base+'/help')
 await page.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}).click()
 await page.waitForURL('**/settings/appearance')
 const callout = page.locator('.guided-tour-callout')
 await callout.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
 const read = () => page.evaluate(() => localStorage.getItem('kinora.guided_tour.v2.default.appearance'))
 const before = await read()
 assert.equal(JSON.parse(before).status,'in_progress')
 await page.getByText('Fine-tune colours, surfaces, type, motion and layout',{exact:true}).click()
 const opener = page.getByRole('button',{name:'Popout live preview',exact:true})
 await opener.click()
 const dialog = page.getByRole('dialog',{name:'Live Interface Preview',exact:true})
 await dialog.waitFor()
 await page.keyboard.press('Escape')
 await dialog.waitFor({state:'hidden'})
 await callout.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
 assert.equal(await read(),before,'dismissing the dialog does not alter the tour checkpoint')
 await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Popout live preview')
 await page.keyboard.press('Escape')
 await callout.waitFor({state:'hidden'})
 const paused = JSON.parse(await read())
 assert.equal(paused.status,'paused')
 assert.equal(paused.stepId,JSON.parse(before).stepId)
 assert.equal(new URL(page.url()).pathname,'/settings/appearance')
 console.log('PASS: Escape dismisses the Live Interface Preview before it pauses the active tour')
} finally { await browser.close() }
