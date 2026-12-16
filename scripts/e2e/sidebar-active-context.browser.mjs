// Actual built navigation chrome; keyboard D-pad mapping, not a physical TV remote.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const digest = data => createHash('sha256').update(data).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: root })
const sha = git('rev-parse', 'HEAD').toString().trim()
assert.equal(sha, process.env.KINORA_E2E_EXPECTED_SHA)
const productFiles=['src/components/Sidebar.tsx','src/lib/sidebarNavigation.ts']
if(process.env.KINORA_163_REMOTE_BACK==='1')productFiles.push('src/components/GuidedTourHost.tsx')
const ownedDiff = git('diff', 'HEAD', '--binary', '--', ...productFiles)
if (process.env.KINORA_E2E_EXPECTED_DIFF_SHA) assert.equal(digest(ownedDiff), process.env.KINORA_E2E_EXPECTED_DIFF_SHA)
else assert.equal(ownedDiff.length, 0)
const modules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../browser-tools/node_modules')
const req = createRequire(path.join(modules, '..', 'package.json'))
const external = process.env.KINORA_CHROMIUM
const packed = external ? null : req('@sparticuz/chromium')
const chromiumBin = packed?.default ?? packed
const { chromium } = req('playwright-core')
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR
const remoteBack = process.env.KINORA_163_REMOTE_BACK === '1'
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true } })
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const dist = await readFile(path.join(root, 'dist/index.html'))
const mixed = '/live?view=channels&tab=catchup'
let browser
try {
  const served = await fetch(origin + mixed)
  assert.ok(served.ok)
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), dist)
  if (evidence) await mkdir(evidence, { recursive: true })
  browser = await chromium.launch({
    executablePath: external ?? await chromiumBin.executablePath(),
    args: chromiumBin?.args?.filter(arg => arg !== '--single-process'),
    headless: true,
  })
  const cases = []
  for (const [width,height,mode] of [[1440,900,'desktop'],[1920,1080,'tv'],[3840,2160,'tv']]) {
    const ctx = await browser.newContext({ viewport: { width,height }, reducedMotion:'reduce', serviceWorkers:'block' })
    try {
      const bad = []
      await ctx.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      await ctx.addInitScript(({origin,mode})=>{
        if(location.origin!==origin) return
        window.p163Inputs=[]
        window.addEventListener('kinora:input-action', e=>{
          const {action,source,rawInput}=e.detail??{}
          if(action==='back'&&window.p163Inputs.length<20)window.p163Inputs.push({action,source,rawInput})
        })
        if(localStorage.getItem('p228-seeded')) return
        localStorage.setItem('p228-seeded','1')
        localStorage.setItem('kinora.version.v1','0.6.2')
        localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
        localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
        localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:mode,layoutMode:mode==='tv'?'tv':'standard',sidebarCollapsed:false,demoMode:false,contextualGuidance:false,soundFeedback:false}))

      },{origin,mode})
      const page = await ctx.newPage()
      page.setDefaultTimeout(8000)
      page.on('pageerror',e=>bad.push(e.message))
      const sidebar = page.locator('aside.sidebar')
      const open = sidebar.getByRole('button',{name:'Live TV',exact:true})
      const panel = page.getByRole('navigation',{name:'Live TV navigation',exact:true})
      const current = '.sidebar [aria-current="page"], .sidebar-flyout [aria-current="page"]'
      const assertCurrent = async href => {
        await page.waitForFunction(({current,href})=>[...document.querySelectorAll(current)].some(el=>el.getAttribute('href')===href),{current,href})
        assert.deepEqual(await page.locator(current).evaluateAll(nodes=>nodes.map(el=>el.getAttribute('href'))),[href])
      }
      for (const [route,href] of [[mixed,'/live?view=channels'],['/live?tab=catchup&group=News','/live'],['/live?group=Catch-up','/live?tab=catchup']]) {
        await page.goto(origin+route)
        await page.waitForFunction(mode=>document.documentElement.dataset.mode===mode,mode)
        await assertCurrent(href)
      }
      await page.goto(origin+mixed)
      await assertCurrent('/live?view=channels')
      const inline = sidebar.locator('#sidebar-children-live')
      assert.equal(await inline.getByRole('link').count(),4)
      assert.equal(await panel.count(),0)
      const record = { width,height,mode,screenshots:[] }
      const capture = async state => {
        if(!evidence)return
        const filename=[mode,width,state].join('-')+'.png'
        const bytes=await page.screenshot({path:path.join(evidence,filename),animations:'disabled'})
        record.screenshots.push({filename,sha256:digest(bytes)})
      }
      await capture('expanded')
      await page.keyboard.press('Control+b')
      await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='collapsed')
      const rails = await sidebar.boundingBox()
      const main = page.locator('main#main')
      const canvasBefore = await main.boundingBox()
      await open.focus()
      await page.keyboard.press('Enter')
      const links = panel.getByRole('link')
      await panel.waitFor()
      assert.equal(await links.count(),4)
      assert.equal(await inline.count(),0)
      await assertCurrent('/live?view=channels')
      assert.equal(await panel.getByRole('link',{name:'Channels',exact:true}).evaluate(el=>document.activeElement===el),true)
      await page.keyboard.press('ArrowDown')
      assert.equal(await panel.getByRole('link',{name:'Catch-Up',exact:true}).evaluate(el=>document.activeElement===el),true)
      await page.keyboard.press('ArrowUp')
      assert.equal(await panel.getByRole('link',{name:'Channels',exact:true}).evaluate(el=>document.activeElement===el),true)
      const flyout = await panel.boundingBox(), canvasAfter = await main.boundingBox()
      assert.ok(flyout.x + flyout.width <= width && flyout.y + flyout.height <= height)
      const trigger = await open.boundingBox()
      // The dock has decorative trailing padding. It is the actual trigger
      // and actionable rail area that need to remain outside the overlay.
      assert.ok(flyout.x >= trigger.x + trigger.width, JSON.stringify({flyout,rails,trigger}))
      assert.ok(await open.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}), 'open rail control must remain hittable')
      assert.ok(Math.abs(canvasAfter.x-canvasBefore.x) < 1 && Math.abs(canvasAfter.width-canvasBefore.width) < 1)
      await capture('compact-direction')
      if(remoteBack&&mode==='tv'){
        const route=page.url()
        const prefs=()=>page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
        const before=await prefs()
        await page.keyboard.press('Backspace')
        await panel.waitFor({state:'hidden'})
        assert.equal(page.url(),route,'Mapped Back belongs to the focused grouped menu, not browser route history')
        assert.equal(await open.evaluate(el=>document.activeElement===el),true)
        assert.deepEqual(await page.evaluate(()=>window.p163Inputs),[{action:'back',source:'remote',rawInput:'Backspace'}])
        assert.equal(await prefs(),before)
        await page.reload()
        await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='collapsed')
        assert.equal(page.url(),route)
        // The collapsed rail mounts its selected child only when this group opens.
        await open.press('Enter')
        await panel.waitFor()
        await assertCurrent('/live?view=channels')
        await page.keyboard.press('Backspace')
        await panel.waitFor({state:'hidden'})
        assert.equal(await open.evaluate(el=>document.activeElement===el),true)
      }else{
        await page.keyboard.press('Escape')
        await panel.waitFor({state:'hidden'})
        assert.equal(await open.evaluate(el=>document.activeElement===el),true)
      }
      await open.click()
      await panel.waitFor()
      await panel.getByRole('link',{name:'TV Guide',exact:true}).click()
      await page.waitForURL(u=>u.pathname==='/live'&&[...u.searchParams.keys()].every(key=>key==='guideDay'))
      await panel.waitFor({state:'hidden'})
      await page.keyboard.press('Control+b')
      await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='expanded')
      await assertCurrent('/live')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      assert.deepEqual(bad,[])
      cases.push({...record, uniqueSelectedContext:true, dpadFocusAndEscape:!remoteBack||mode!=='tv',
        mappedBackAndPersisted:remoteBack&&mode==='tv', pointerNavigationRetained:true, canvasUntouched:true})
    } finally { await ctx.close() }
  }
  assert.equal(cases.length,3)
  console.log(JSON.stringify({sha,ownedDiffSha256:digest(ownedDiff),indexSha256:digest(dist),cases},null,2))
} finally { try { await browser?.close() } finally { await server.close() } }
