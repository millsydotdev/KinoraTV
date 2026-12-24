import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { preview } from 'vite'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const require = createRequire(path.join(tools, '..', 'package.json'))
const packed = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const bin = packed?.default ?? packed
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const indexHash = digest(await readFile(path.join(root, 'dist/index.html')))
const componentHash = digest(await readFile(path.join(root, 'src/components/TrailerPlayerModal.tsx')))
const csp = JSON.parse(await readFile(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).app.security.csp
assert.equal(csp['default-src'], "'self'")
assert.equal(csp['frame-src'], undefined)
assert.equal(csp['media-src'], 'blob: kstream://localhost http://kstream.localhost')
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false } })
const localPath = '/__trailer-owned/refused.mp4'
const key = 'kinora.personalMediaLibrary.v1'
const videoId = 'abCDeF12345'
const inputs = [
  { id: 'custom-res-preview-provider', name: 'Authored recognised provider preview', url: 'https://youtu.be/' + videoId },
  { id: 'custom-res-preview-unknown', name: 'Authored unknown embed preview', url: 'https://player.fixture.invalid/embed/nope' },
  { id: 'custom-res-preview-direct', name: 'Authored direct preview', url: localPath },
]
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
if (evidenceDir) await mkdir(evidenceDir, { recursive: true })
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  assert.equal(digest(Buffer.from(await (await fetch(origin + '/movies')).arrayBuffer())), indexHash)
  browser = await chromium.launch({ headless: true, args: bin?.args?.filter(arg => arg !== '--single-process'), executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath() })
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
    if (process.env.KINORA_E2E_WIDTH && Number(process.env.KINORA_E2E_WIDTH) !== width) continue
    for (const native of [false, true]) {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce', serviceWorkers: 'block' })
      const foreign = [], direct = []
      try {
        await context.route('**/*', route => {
          const url = new URL(route.request().url())
          if (url.protocol === 'data:') return route.continue()
          if (url.origin !== origin) {
            foreign.push({ host: url.hostname, type: route.request().resourceType() })
            return route.abort()
          }
          if (url.pathname === localPath) {
            direct.push({ method: route.request().method(), type: route.request().resourceType() })
            return route.fulfill({ status: 503, contentType: 'text/plain', body: 'Authored local access refusal' })
          }
          return route.continue()
        })
        await context.addInitScript(({ inputs, key, native }) => {
          const seed = (name, value) => { if (localStorage.getItem(name) === null) localStorage.setItem(name, JSON.stringify(value)) }
          localStorage.setItem('kinora.version.v1', '0.6.2')
          seed('kinora.prefs.v2', { demoMode: false, soundFeedback: false })
          seed('kinora.onboarding.v2', { version:2, status:'completed', path:'easy', step:'done', interests:[], completedSteps:[], unresolvedRequirements:[], pendingOperations:[], startedAt:1, updatedAt:2, completedAt:2, legacyConfigured:false })
          seed('kinora.whats_new_seen.v2.default', { versions:['0.6.2'], features:[], pendingVersions:[], deferredVersions:[] })
          const records = inputs.map(v => ({
            id:v.id, name:v.name, description:'Authored reference, not a playable title.', resourceType:'archive', category:'movies',
            subcategory:'film-archives', provider:'Authored test archive', url:'https://archive.fixture.invalid/'+v.id,
            discoveryUrl:'https://archive.fixture.invalid/'+v.id, dateDiscovered:'2026-01-01', lastVerified:'Not checked',
            verificationStatus:'discovered', supportedByKinora:false, provides:'Archive finding aid', tags:['archive','personal'],
            trailerUrl:v.url.startsWith('/') ? location.origin+v.url : v.url,
          }))
          seed(key, { version:1, lastUpdated:1, items:Object.fromEntries(records.map(r=>[r.id,{resourceId:r.id,addedAt:1,enabled:true,isFavourite:false}])), customResources:Object.fromEntries(records.map(r=>[r.id,r])) })
          window.previewHandoffs = []
          // Capture only the explicit handoff destination, never open a real provider.
          window.open = (...args) => { window.previewHandoffs.push(args); return null }
          if (native) {
            window.isTauri = true
            window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
            window.__TAURI_INTERNALS__ = {
              metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
              async invoke(command) {
                if (command==='load_sources') return {sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
                if (command==='app_info') return {version:'0.6.2',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
                if (command==='get_platform_mode') return {mode:'standalone',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
                if (['get_local_libraries','dvr_get_recordings','dvr_get_rules','get_downloads'].includes(command)) return []
                return null
              },
            }
          }
        }, { inputs, key, native })
        const page = await context.newPage()
        page.setDefaultTimeout(12000)
        const hit = el => touch ? el.tap() : el.press('Enter')
        const handoffs = () => page.evaluate(() => window.previewHandoffs)
        const capture = async name => { if (evidenceDir) await page.screenshot({path:path.join(evidenceDir,`${width}-${native?'native-shaped':'web'}-${name}.png`),animations:'disabled'}) }
        await page.goto(origin + '/movies')
        const list = page.getByRole('region', { name: 'My List', exact: true })
        await list.waitFor()
        for (const input of inputs) {
          const href = '/movies/' + encodeURIComponent(input.id)
          await Promise.all([page.waitForURL(u=>u.pathname===href), hit(list.locator('a[href='+JSON.stringify(href)+']'))])
          const article = page.locator('article.detail')
          await article.getByRole('heading',{name:input.name,exact:true}).waitFor()
          await hit(article.getByRole('button',{name:'View Source Preview',exact:true}))
          const modal = page.getByRole('dialog',{name:'Source preview: '+input.name,exact:true})
          await modal.waitFor()
          assert.equal(await modal.locator('iframe').count(),0)
          assert.equal(await modal.getByRole('link',{name:'Watch Full Feature'}).count(),0)
          if (input.id.endsWith('provider')) {
            await modal.getByRole('heading',{name:'External Preview',exact:true}).waitFor()
            const action=modal.getByRole('button',{name:'Open Preview in Browser',exact:true})
            await hit(action)
            const confirmation=page.getByRole('dialog',{name:'Open External Preview?',exact:true})
            await confirmation.waitFor()
            assert.deepEqual(await handoffs(),[])
            await hit(confirmation.getByRole('button',{name:'Cancel',exact:true}))
            await confirmation.waitFor({state:'hidden'})
            assert.deepEqual(await handoffs(),[])
            await modal.waitFor()
            await capture('external')
            await hit(action)
            await hit(confirmation.getByRole('button',{name:'Open in Browser',exact:true}))
            await confirmation.waitFor({state:'hidden'})
            assert.deepEqual(await handoffs(),[['https://www.youtube.com/watch?v='+videoId,'_blank','noopener,noreferrer']])
          } else {
            await modal.getByRole('heading',{name:'Source Preview Unavailable',exact:true}).waitFor()
            assert.equal(await modal.getByRole('button',{name:'Open Preview in Browser'}).count(),0)
            if (input.id.endsWith('unknown')) await modal.getByRole('status').filter({hasText:'not a supported video'}).waitFor()
            else if (native) await modal.getByRole('status').filter({hasText:'desktop player transport'}).waitFor()
            else await modal.getByRole('status').filter({hasText:'could not be played'}).waitFor()
            await capture(input.id.endsWith('unknown')?'unknown':'direct')
          }
          await hit(modal.getByRole('button',{name:'Close preview',exact:true}))
          await modal.waitFor({state:'hidden'})
          await page.goBack()
          await list.waitFor()
        }
        assert.equal(await page.locator('iframe').count(),0)
        assert.deepEqual(foreign.filter(r=>r.type!=='image'),[])
        assert.ok(native?direct.length===0:direct.length>0)
        assert.ok(direct.every(r=>r.method==='GET'&&r.type==='media'))
        console.log(JSON.stringify({width,height,nativeShaped:native,indexHash,componentHash,providerHandOff:'confirmed only',unknown:'refused without frame',directRequests:direct.length,foreignNonImage:0}))
      } finally { await context.close() }
    }
  }
} finally {
  await browser?.close()
  await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()))
}
