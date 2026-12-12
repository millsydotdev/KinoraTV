#!/usr/bin/env node
// Original #236/#237: publisher identity and paging on the actual app.
// Feed bytes come from an authored bridge fixture; no publisher or playback request is sent.
// Serve the exact existing built app once; this script never starts Vite.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname, '127.0.0.1')
const tools = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const version = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8')).version
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const bundle = process.env.KINORA_CHROMIUM ? null
  : (await import(pathToFileURL(path.join(tools, '@sparticuz/chromium/build/index.js')))).default
const browser = await chromium.launch({
  executablePath: process.env.KINORA_CHROMIUM ?? await bundle.executablePath(),
  args: bundle?.args, headless: true,
})
const widthOnly = Number(process.env.KINORA_E2E_WIDTH || 0)
assert.ok([0, 1440, 390].includes(widthOnly))
const kindOnly = process.env.KINORA_E2E_FEED_KIND
assert.ok(!kindOnly || ['news','sports'].includes(kindOnly))
const makeArticles = (family) => Array.from({length:32},(_,i) => {
  const number = String(i+1).padStart(2,'0')
  return { title: 'Authored ' + family + ' headline ' + number,
    url: 'https://publisher-fixture.invalid/' + family + '/article-'+number,
    summary: 'Owned ' + family + ' summary ' + number }
})
const feed = (family,articles) => '<rss version="2.0"><channel><title>Authored ' + family + ' feed</title>' +
  articles.map((a) => '<item><title>' + a.title + '</title><link>' + a.url + '</link><description>' + a.summary + '</description></item>').join('')+
  '</channel></rss>'
async function scenario(w,h,family) {
  const articles=makeArticles(family)
  const origin='https://publisher-fixture.invalid'
  const endpoint=origin+'/'+family+'/feed.xml'
  const context=await browser.newContext({viewport:{width:w,height:h},hasTouch:w===390,
    serviceWorkers:'block',reducedMotion:'reduce'})
  try {
    await context.route('**/*', (r)=>new URL(r.request().url()).origin===base?r.continue():r.abort())
    await context.addInitScript(({version,endpoint,xml,family})=>{
      localStorage.setItem('kinora.version.v1',version)
      localStorage.setItem('kinora.onboarding.v2',JSON.stringify({
        version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],
        unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false,
      }))
      localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false}))
      localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({
        versions:[version],features:[],pendingVersions:[],deferredVersions:[],
      }))
      const resource={id:'authored-feed-'+family, name:'Authored '+family+' publisher', category:family,
        subcategory:family==='sports'?'sports-news':'General',resourceType:'rss',description:'Authored local fixture',
        provider:'Authored publisher', dateDiscovered:'2026-01-01', lastVerified:'2026-01-01',verificationStatus:'verified',
        url:endpoint,discoveryUrl:endpoint,provides:'Headline summaries',supportedByKinora:true,
        tags:[family==='sports'?'sports-publisher-feed':'news-feed',family,'personal']}
      localStorage.setItem('kinora.personalMediaLibrary.v1',JSON.stringify({
        version:1,items:{[resource.id]:{resourceId:resource.id,addedAt:1,isFavourite:false,enabled:true}},
        customResources:{[resource.id]:resource},lastUpdated:1,
      }))
      window.newsIPC237=[]
      window.isTauri=true
      window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}}
      window.__TAURI_INTERNALS__={
        metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},
        transformCallback:()=>0,convertFileSrc:(s)=>s,
        async invoke(cmd,args={}) {
          switch(cmd){
            case 'app_info': return {version,os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
            case 'load_sources': return {sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
            case 'get_local_libraries':
            case 'dvr_get_recordings':
            case 'dvr_get_rules': return []
            case 'fetch_feed_xml':
              window.newsIPC237.push([cmd,args.url])
              if(args.url!==endpoint)throw Error('Unexpected feed')
              return xml
            case 'open_stream':
              window.newsIPC237.push([cmd])
              throw Error('This is an article report, not a playback source')
            default:return null
          }
        }
      }
    },{version,endpoint,xml:feed(family,articles),family})
    const page=await context.newPage()
    const hit=(loc)=>w===390?loc.tap():loc.press('Enter')
    const heading=family==='news'?'News desk':'Sports reports'
    if(family==='news'){
      await page.goto(base+'/sources?tab=my-sources')
      const opener=page.getByRole('button',{name:'Open details for Authored news publisher',exact:true})
      const card=page.locator('.res-card').filter({has:opener})
      await opener.waitFor()
      await card.getByText('News Publisher Feed',{exact:true}).waitFor()
      await hit(opener)
      const dialog=page.getByRole('dialog',{name:'Authored news publisher',exact:true})
      await dialog.waitFor()
      const cap=dialog.locator('.res-cap-pill')
      assert.equal((await cap.textContent()).trim(),'News Publisher Feed')
      await dialog.getByText('Headlines and summaries only',{exact:false}).waitFor()
      assert.equal(await dialog.getByText(/Browse Episodes|Play Stream|Check Availability|Open Resource Portal/).count(),0)
      const link=dialog.getByRole('link',{name:'Open News desk',exact:true})
      await hit(link)
      await page.waitForURL(u=>u.pathname==='/news')
      assert.deepEqual(await page.evaluate(()=>window.newsIPC237),[])
      console.log(JSON.stringify({width:w,fix:'publisher classification',label:'News Publisher Feed', noTransport:true}))
    }else await page.goto(base+'/'+family)
    const panel=page.getByRole('region',{name:heading,exact:true})
    await hit(panel.getByRole('button',{name:'Load headlines',exact:true}))
    await panel.getByRole('status').filter({hasText:/32 headlines/}).waitFor()
    const heads=()=>panel.locator('.news-feed-list li strong').allTextContents()
    assert.deepEqual(await heads(),articles.slice(0,15).map((a)=>a.title))
    const more=panel.getByRole('button',{name:'Show more headlines',exact:true})
    const summary=(article)=>panel.getByRole('button',{name:'Read feed summary for '+article.title,exact:true})
    for(const [targetIndex,visible] of [[15,30],[30,32]]){
      await hit(more)
      const target=summary(articles[targetIndex])
      await target.waitFor()
      assert.deepEqual(await heads(),articles.slice(0,visible).map((a)=>a.title))
      assert.equal(await target.evaluate((node)=>node===document.activeElement),true)
      {
        const hitTarget=await target.evaluate((node)=>{
          const b=node.getBoundingClientRect()
          return node.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))
        })
        assert.equal(hitTarget,true,'Revealed row should be reachable and not obscured')
      }
    }
    assert.equal(await more.count(),0)
    const row=summary(articles[30])
    await hit(row)
    const reader=panel.getByRole('article',{name:articles[30].title,exact:true})
    await reader.getByText(articles[30].summary,{exact:true}).waitFor()
    assert.equal(await reader.getByRole('link',{name:'Read full article on publisher site',exact:true}).getAttribute('href'),articles[30].url)
    await hit(reader.getByRole('button',{name:'Back to headlines',exact:true}))
    await reader.waitFor({state:'hidden'})
    assert.equal(await row.evaluate((node)=>node===document.activeElement),true)
    assert.deepEqual(await page.evaluate(()=>window.newsIPC237),[['fetch_feed_xml',endpoint]])
    console.log(JSON.stringify({width:w,family,counts:[15,30,32],focusFirstNew:true,exactSummary:true,externalNavigation:false}))
  } finally { await context.close() }
}
try {
  for(const [w,h] of [[1440,900],[390,844]])if(!widthOnly||widthOnly===w)
    for(const family of ['news','sports'])if(!kindOnly||kindOnly===family)await scenario(w,h,family)
} finally { await browser.close() }
