#!/usr/bin/env node
// Same real app and real storage in two disposable Chromium tabs. Authored PNG, no providers.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { access } from 'node:fs/promises'
import { preview } from 'vite'
const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root, 'dist/index.html')).catch(() => { throw new Error('Run npm run build first') })
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bundle=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/index.js')))).default
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version
const key='kinora.custom_artwork.v1'
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const entry=(contentId,title,artworkType)=>({contentId,title,artworkType,id:'authored-'+artworkType,aspectRatio:'2:3',dataUrl:png,fileName:'authored.png',fileSize:70,width:1,height:1,mimeType:'image/png',assignedAt:1,updatedAt:2})
const movie=entry('movie:authored-echo','Authored Film Echo','movie-poster')
const series=entry('series:authored-echo','Authored Series Echo','series-poster')
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false } })
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  browser = await chromium.launch({ executablePath: process.env.KINORA_CHROMIUM ?? await bundle.executablePath(), args: bundle?.args, headless: true })
  for(const width of [1440,390]){
    const context=await browser.newContext({viewport:{width,height:width===390?844:900},hasTouch:width===390,reducedMotion:'reduce',serviceWorkers:'block'})
    try{
      await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
      await context.addInitScript(({origin,version,key,records})=>{
        if(location.origin!==origin||localStorage.getItem('kinora-e2e-266-artwork-seeded'))return
        localStorage.setItem('kinora-e2e-266-artwork-seeded','1')
        localStorage.setItem('kinora.version.v1',version)
        localStorage.setItem('kinora.onboarding.v2',JSON.stringify({
          version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],
          unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false,
        }))
        localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
        localStorage.setItem(key,JSON.stringify(Object.fromEntries(records.map(record=>[record.contentId,record]))))
      },{origin,version,key,records:[movie,series]})
      const stale=await context.newPage(), fresh=await context.newPage()
      const card=(page,record)=>page.locator('.artwork-card').filter({has:page.getByRole('heading',{name:record.title,exact:true})})
      const restore=(page)=>card(page,movie).getByRole('button',{name:'Restore Auto',exact:true})
      const act=button=>width===390?button.tap():button.press('Enter')
      const read=page=>page.evaluate(storeKey=>JSON.parse(localStorage.getItem(storeKey)),key)
      await stale.goto(origin+'/artwork')
      await fresh.goto(origin+'/artwork')
      for(const tab of [stale,fresh]){
        await restore(tab).waitFor()
        await card(tab,series).waitFor()
      }
      const original=await read(stale)
      assert.deepEqual(original[movie.contentId],movie)
      assert.deepEqual(original[series.contentId],series)
      await act(restore(fresh)) // genuine normal restore, other tab receives no app custom event
      await card(fresh,movie).waitFor({state:'detached'})
      assert.deepEqual(await read(fresh),{[series.contentId]:series})
      await restore(stale).waitFor() // exact documented stale action, not a synthetic handler call
      await act(restore(stale))
      assert.deepEqual(await read(stale),{[series.contentId]:series},'stale Film Restore Auto must not delete independent Series art')
      assert.equal(await stale.getByText('Restored automatic artwork for '+movie.title,{exact:true}).count(),0)
      await fresh.reload()
      await card(fresh,series).waitFor()
      assert.equal(await card(fresh,movie).count(),0)
      const img=card(fresh,series).getByRole('img',{name:series.title,exact:true})
      assert.ok(await img.evaluate(async el=>{ await el.decode(); return el.naturalWidth>0 }))
      console.log(JSON.stringify({width,initialStored:2,afterExactRestore:1,afterStaleRestore:1,sameSeriesDecoded:true}))
    }finally{await context.close()}
  }
} finally {
  try { await browser?.close() } finally { await server.close() }
}

