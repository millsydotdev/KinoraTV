#!/usr/bin/env node
// Actual Add Source interaction with authored RSS, Atom, raster and PCM fixtures.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { preview } from 'vite'

const hash = data => createHash('sha256').update(data).digest('hex')
const revision = execFileSync('git', ['rev-parse','HEAD'], { encoding:'utf8' }).trim()
assert.match(process.env.KINORA_E2E_EXPECTED_SHA ?? '', /^[a-f0-9]{40}$/)
assert.equal(revision, process.env.KINORA_E2E_EXPECTED_SHA)
const delta = hash(execFileSync('git', ['diff','--binary','HEAD','--','src/lib/podcast/parser.ts']))
assert.equal(delta, process.env.KINORA_245_PRODUCT_DELTA)
const old = process.env.KINORA_245_OLD === '1'
if (old) assert.equal(delta, hash(''))
const compiled = hash(await readFile('dist/index.html'))
const tools = resolve(process.env.KINORA_BROWSER_TOOLS)
const {chromium} = await import(pathToFileURL(resolve(tools,'playwright-core/index.mjs')))
const bundled = process.env.KINORA_CHROMIUM ? null
  : (await import(pathToFileURL(resolve(tools,'@sparticuz/chromium/build/esm/index.js')))).default

const host = await preview({configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true}})
const base = 'http://127.0.0.1:' + host.httpServer.address().port
const wav = Buffer.alloc(44 + 24000 * 4)
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(12000, 24); wav.writeUInt32LE(24000, 28)
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
for (let i = 44; i < wav.length; i += 2) wav.writeInt16LE(Math.round(1300 * Math.sin((i - 44) * Math.PI * 349 / 12000)), i)
const png = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mNk+M9QzwAEAAH+Afm22o3NAAAAAElFTkSuQmCC','base64')]
const ns = 'http://www.itunes.com/dtds/podcast-1.0.dtd'
const feedFixture = kind => {
 const display = kind === 'rss' ? 'RSS' : 'Atom'
 const title = 'Owned ' + display + ' Audio'
 const episode = display + ' Field Recording'
 const feedUrl = 'https://podcast-fixture.invalid/feeds/' + kind + '.xml'
 const cover = 'https://podcast-fixture.invalid/art/' + kind + '.png'
 const audio = 'https://podcast-fixture.invalid/media/' + kind + '.wav'
 const stream = 'http://kstream.localhost/' + (kind === 'rss' ? '0245' : '2450').repeat(8)
 const xml = kind === 'rss'
  ? `<rss xmlns:itunes="${ns}" version="2.0"><channel><title>${title}</title><image><url>../art/rss.png</url></image><item><title>${episode}</title><guid>rss-owned</guid><enclosure url="../notes.pdf" type="application/pdf"/><enclosure url="../media/rss.wav" length="${wav.length}" type="audio/wav"/></item></channel></rss>`
  : `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:itunes="${ns}"><title>${title}</title><logo>../art/atom.png</logo><entry><title>${episode}</title><id>urn:owned:atom</id><link rel="enclosure" href="../image.png" type="image/png"/><link rel="enclosure" href="../media/atom.wav" length="${wav.length}" type="audio/wav"/></entry></feed>`
 return {title,episode,feedUrl,cover,audio,stream,xml}
}

let browser
try {
 const served=await fetch(base+'/sources/add?kind=podcast',{redirect:'error'})
 assert.equal(served.status,200)
 assert.equal(hash(Buffer.from(await served.arrayBuffer())),compiled)
 browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bundled.executablePath(),args:bundled?.args.filter(arg=>arg!=='--single-process'),headless:true})
 for(const [kind,width] of [['rss',1440],['atom',390]]) {
  const fixture=feedFixture(kind)
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  try {
   const page=await ctx.newPage()
   page.setDefaultTimeout(8000)
   const err=[], blocked=[]
   page.on('pageerror',error=>err.push(error.message))
   await ctx.route('**/*',async route=>{
    const url=route.request().url()
    if(url===fixture.stream){
     const [,start,end]=route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)??[]
     const lo=Number(start??0),hi=Math.min(end?Number(end):wav.length-1,wav.length-1)
     const headers={'Access-Control-Allow-Origin':base,'Accept-Ranges':'bytes','Cache-Control':'no-store'}
     if(lo>hi)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+wav.length}})
     if(start)headers['Content-Range']='bytes '+lo+'-'+hi+'/'+wav.length
     return route.fulfill({status:start?206:200,headers,contentType:'audio/wav',body:wav.subarray(lo,hi+1)})
    }
    if(url.startsWith(base+'/')||url.startsWith('data:')||url.startsWith('blob:'+base+'/'))return route.continue()
    blocked.push(url);return route.abort()
   })
   await ctx.addInitScript(({f,img})=>{
    const seed=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
    seed('kinora.version.v1','0.6.2')
    seed('kinora.prefs.v2',{themeMode:'dark',demoMode:false})
    seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[]})
    seed('kinora.whats_new_seen.v2.default',{versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]})
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__245={feeds:[],art:[],opened:[],writes:[],unexpected:[]}
    const trace=window.__245
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
     async invoke(cmd,args={}){
      if(cmd==='app_info')return{name:'Kinora',version:'0.6.2',profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
      if(cmd==='get_platform_mode')return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
      if(cmd==='load_sources')return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
      if(['get_local_libraries','get_downloads','dvr_get_recordings','dvr_get_rules'].includes(cmd))return[]
      if(cmd==='load_podcast_profile')return sessionStorage.getItem('proof-vault-245:'+args.profileId)
      if(cmd==='save_podcast_profile'){
       trace.writes.push({profileId:args.profileId});sessionStorage.setItem('proof-vault-245:'+args.profileId,args.data);return null
      }
      if(cmd==='fetch_feed_xml'&&args.url===f.feedUrl){trace.feeds.push(args.url);return f.xml}
      if(cmd==='fetch_artwork') {
       if(args.url===f.cover){trace.art.push(args.url);return {artwork:{mimeType:'image/png',bytes:img},failure:null}}
       return {artwork:null,failure:null}
      }
      if(cmd==='open_stream'&&args.url===f.audio){trace.opened.push(args.url);return{url:f.stream,session:245,format:'direct'}}
      if(cmd==='close_stream'&&args.session===245)return null
      if(['fetch_feed_xml','open_stream','start_download'].includes(cmd))trace.unexpected.push(cmd)
      return null
     }}
   },{f:fixture,img:png})
   const click=loc=>touch?loc.tap():loc.press('Enter')
   await page.goto(base+'/sources/add?kind=podcast')
   await page.getByLabel('RSS Feed URL').fill(fixture.feedUrl)
   await click(page.getByRole('button',{name:'Validate & Review',exact:true}))
   if(old){
    await page.getByText('No playable audio episodes were found in this feed.',{exact:true}).waitFor()
    const noSubscription=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('proof-vault-245:default')??'{}').subscriptions??[])
    assert.deepEqual(noSubscription,[])
   }else{
    await page.getByRole('heading',{name:fixture.title,exact:true}).waitFor()
    await page.getByText('1 audio episodes found. Playback has not been tested.',{exact:true}).waitFor()
    await page.getByText(fixture.episode,{exact:true}).waitFor()
    await click(page.getByRole('button',{name:'Continue',exact:true}))
    await click(page.getByRole('button',{name:'Add Source',exact:true}))
    await page.waitForURL(url=>url.pathname==='/sources')
    const vault=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('proof-vault-245:default')))
    assert.equal(vault.subscriptions[0].feedUrl,fixture.feedUrl)
    const saved=Object.values(vault.episodes).flat()
    assert.equal(saved.length,1)
    assert.equal(saved[0].audioUrl,fixture.audio)
    assert.equal(saved[0].artworkUrl,fixture.cover)
    await page.getByRole('link',{name:'Open Podcasts',exact:true}).click()
    await page.waitForURL(url=>url.pathname==='/podcasts')
    await click(page.getByRole('button',{name:fixture.title+' (1)',exact:true}))
    const dialog=page.getByRole('dialog',{name:fixture.title,exact:true})
    await dialog.waitFor()
    const cover=dialog.getByRole('img',{name:fixture.title,exact:true})
    await cover.waitFor()
    await page.waitForFunction(()=>[...document.querySelectorAll('dialog .podcast-feed-cover img')].some(i=>i.naturalWidth===2&&i.naturalHeight===2))
    await click(dialog.getByRole('button',{name:'Play '+fixture.episode,exact:true}))
    const decode=await page.waitForFunction(stream=>{
     const a=document.querySelector('.audio-player-bar audio')
     return a?.currentSrc===stream&&!a.paused&&a.currentTime>.3&&a.webkitAudioDecodedByteCount>0?{position:a.currentTime,bytes:a.webkitAudioDecodedByteCount}:false
    },fixture.stream).then(result=>result.jsonValue())
    assert.equal(decode.bytes>0,true)
    const trace=await page.evaluate(()=>window.__245)
    assert.deepEqual(trace.opened,[fixture.audio])
    assert.ok(trace.art.includes(fixture.cover))
    assert.ok(trace.writes.every(item=>item.profileId==='default'))
    assert.deepEqual(trace.unexpected,[])
    console.log(JSON.stringify({kind,width,revision,delta,compiled,audioBytes:decode.bytes,position:decode.position,sourceReadback:true,relativeCover:true,native:false,externalProvider:false}))
   }
   assert.deepEqual(err,[])
   assert.deepEqual(blocked,[])
   if(old)console.log(JSON.stringify({kind,width,revision,delta,compiled,unexpectedEmpty:true,subscriptionSaved:false}))
  }finally{await ctx.close()}
 }
}finally{try{await browser?.close()}finally{await host.close()}}
