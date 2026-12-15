import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { access } from 'node:fs/promises'
import { preview } from 'vite'
import path from 'node:path'
// Exercise the built application with disposable profiles, no upstream requests.
const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root, 'dist/index.html')).catch(() => { throw new Error('Run npm run build first') })
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const require = createRequire(path.join(tools, '..', 'package.json'))
const packed = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const bin = packed?.default ?? packed
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false } })
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  browser = await chromium.launch({ headless: true, args: bin?.args?.filter(arg => arg !== '--single-process'), executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath() })
  for (const [width,height,touch] of [[1440,900,false],[390,844,true]]) {
    const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
    try {
      await context.route('**/*', r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort())
      await context.addInitScript(()=>{
        if(localStorage.getItem('kinora.version.v1')) return
        localStorage.setItem('kinora.version.v1','0.6.2')
        localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
        localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
      })
      const page=await context.newPage(), errors=[]
      page.on('pageerror', e=>errors.push(String(e)))
      page.setDefaultTimeout(6000)
      const destinations = [
        ['Accent colour','set-accent-colour','appearance'],
        ['Theme presets','set-curated-visual-presets','appearance'],
        ['Text size and motion','set-text-scale','appearance'],
        ['Glass material controls','material-preset','appearance',true,false],
        ['Material performance tier','material-performance-tier','appearance',true,true],
        ['Live material preview','appearance-studio-stage-title','appearance',false,false,false],
        ['Automatic refresh schedule','set-refresh-sources','sources'],
        ['Notifications','set-notifications','notifications'],
        ['Feature flags','set-feature-flags','labs'],
        ['Updates','set-updates','about'],
      ]
      for(const [label,id,section,materialOpen=false,advancedOpen=false,fineTuneOpen=section==='appearance'] of destinations) {
        await page.goto(origin+'/settings/appearance',{waitUntil:'domcontentloaded'})
        const input=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
        await input.waitFor()
        assert.equal(await page.locator('details.appearance-customize').evaluate(e=>e.open),false)
        const before=await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
        await input.fill(label)
        const option=page.getByRole('listbox',{name:'Matching settings'}).getByRole('option',{name:label,exact:true})
        await option.waitFor()
        if (touch) await option.tap()
        else {
          const optionId=await option.getAttribute('id')
          const optionCount=await page.getByRole('listbox',{name:'Matching settings'}).getByRole('option').count()
          for(let i=0;i<=optionCount;i++) {
            if(await input.getAttribute('aria-activedescendant')===optionId) break
            await input.press('ArrowDown')
          }
          assert.equal(await input.getAttribute('aria-activedescendant'),optionId)
          await input.press('Enter')
        }
        await page.waitForURL(u=>u.pathname==='/settings/'+section && u.searchParams.get('highlight')===id)
        await page.waitForFunction(id=>document.activeElement?.id===id,id)
        if (section === 'appearance') {
          assert.equal(await page.locator('details.appearance-customize').evaluate(e=>e.open),fineTuneOpen)
          assert.equal(await page.locator('details.appearance-material-disclosure').evaluate(e=>e.open),materialOpen)
          assert.equal(await page.locator('details.settings-material-advanced').filter({has:page.locator('#material-performance-tier')}).evaluate(e=>e.open),advancedOpen)
        }
        const target=page.locator('#'+id)
        if(materialOpen) assert.equal(await target.evaluate(element=>element instanceof HTMLSelectElement),true)
        const shown=await target.evaluate(e=>{const b=e.getBoundingClientRect();return b.bottom>0&&b.top<innerHeight&&b.right>0&&b.left<innerWidth})
        assert.equal(shown,true)
        assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),before)
        console.log(JSON.stringify({width,height,touch,label,id,status:"passed"}))
      }
      const activate = (control) => touch ? control.tap() : control.press('Enter')
      for (const address of ['/settings/retired-category','/settings?section=retired-category']) {
        await page.goto(origin+address,{waitUntil:'domcontentloaded'})
        await page.waitForURL(u=>u.pathname==='/settings/retired-category')
        const panel=page.getByRole('region',{name:'Settings options'})
        await panel.getByRole('heading',{name:'Settings section not found',exact:true}).waitFor()
        assert.equal(await panel.getByText('Software updates',{exact:true}).count(),0)
        await activate(panel.getByRole('link',{name:'Open Appearance',exact:true}))
        await page.waitForURL(u=>u.pathname==='/settings/appearance')
      }
      await page.goto(origin+'/help',{waitUntil:'domcontentloaded'})
      const diagnostics=page.getByRole('navigation',{name:'Quick help'}).getByRole('link',{name:'Diagnostics',exact:true})
      await activate(diagnostics)
      await page.waitForURL(u=>u.pathname==='/settings/data' && u.searchParams.get('highlight')==='set-diagnostic-report')
      await page.waitForFunction(()=>document.activeElement?.id==='set-diagnostic-report')
      await page.locator('#set-diagnostic-report').getByRole('button',{name:'Review report',exact:true}).waitFor()
      await page.goto(origin+'/settings/about',{waitUntil:'domcontentloaded'})
      const updates=page.getByRole('group',{name:'Software updates',exact:true})
      await updates.getByText('Update checks are available in the installed app, not in this browser preview.',{exact:true}).waitFor()
      assert.equal(await page.locator('#set-updates').count(),1)
      assert.equal(await updates.getByRole('button',{name:'Check for updates',exact:true}).count(),0)
      assert.equal(await updates.getByRole('combobox',{name:'Update release channel',exact:true}).count(),0)
      assert.equal(await page.getByRole('switch',{name:'Automatic update checks',exact:true}).count(),0)
      const checkedBefore=await page.evaluate(()=>localStorage.getItem('kinora.update_last_checked.v1'))
      await activate(updates.getByRole('button',{name:"What's New & History",exact:true}))
      const notes=page.locator('dialog.whats-new-backdrop[open]')
      await notes.waitFor()
      await activate(notes.getByRole('button',{name:'Close release notes',exact:true}))
      await notes.waitFor({state:'hidden'})
      assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.update_last_checked.v1')),checkedBefore)
      console.log(JSON.stringify({width,touch,retiredSettings:true,diagnosticFocus:true,webUpdaterUnavailable:true,releaseNotesRetained:true}))
      assert.deepEqual(errors,[])
    } finally {await context.close()}
  }
} finally {
  try { await browser?.close() } finally { await server.close() }
}

