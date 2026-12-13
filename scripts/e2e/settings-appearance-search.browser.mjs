import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { access } from 'node:fs/promises'
import { preview } from 'vite'
import path from 'node:path'
// Exercise the built application with disposable profiles, no upstream requests.
const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root, 'dist/index.html')).catch(() => { throw new Error('Run npm run build first') })
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const bin = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(tools, '@sparticuz/chromium/build/index.js')))).default
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false } })
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  browser = await chromium.launch({ headless: true, args: bin?.args, executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath() })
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
      for(const [label,id] of [['Accent colour','set-accent-colour'],['Theme presets','set-curated-visual-presets'],['Text size and motion','set-text-scale']]) {
        await page.goto(origin+'/settings/appearance')
        const input=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
        await input.waitFor()
        assert.equal(await page.locator('details.appearance-customize').evaluate(e=>e.open),false)
        const before=await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
        await input.fill(label)
        const option=page.getByRole('option',{name:label,exact:true})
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
        await page.waitForURL(u=>u.pathname==='/settings/appearance' && u.searchParams.get('highlight')===id)
        await page.waitForFunction(id=>document.activeElement?.id===id,id)
        assert.equal(await page.locator('details.appearance-customize').evaluate(e=>e.open),true)
        const target=page.locator('#'+id)
        const shown=await target.evaluate(e=>{const b=e.getBoundingClientRect();return b.bottom>0&&b.top<innerHeight&&b.right>0&&b.left<innerWidth})
        assert.equal(shown,true)
        assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),before)
        console.log(JSON.stringify({width,height,touch,label,id,status:"passed"}))
      }
      assert.deepEqual(errors,[])
    } finally {await context.close()}
  }
} finally {
  try { await browser?.close() } finally { await server.close() }
}

