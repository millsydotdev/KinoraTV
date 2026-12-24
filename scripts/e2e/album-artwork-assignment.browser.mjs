#!/usr/bin/env node
// #242: actual Music folder/artist/album identity, trusted playback, no native scanner claims.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {preview as vitePreview} from 'vite'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'

const server=await vitePreview({root:process.cwd(),configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true}})
const origin=new URL('http://127.0.0.1:'+server.httpServer.address().port)
assert.equal(origin.origin,origin.href.slice(0,-1))
assert.equal(origin.hostname,'127.0.0.1')
assert.equal(origin.protocol,'http:')
const ui='http://tauri.localhost'
const out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(out)
const red=process.env.KINORA_242_RED==='1'
const widthOnly=Number(process.env.KINORA_242_WIDTH||0)
assert.ok([0,1440,390].includes(widthOnly))
const sha=x=>createHash('sha256').update(x).digest('hex')
const revision='2948bfa73ef502c7beb3dbcb1da160383f31f5e6'
const source=sha(await readFile('src/screens/MusicScreen.tsx'))
assert.equal(source,process.env.KINORA_EXPECT_MUSIC)
assert.equal(sha(await readFile('src/screens/Search.tsx')),process.env.KINORA_EXPECT_SEARCH)
const index=sha(await readFile('dist/index.html'))
assert.equal(index,process.env.KINORA_EXPECT_INDEX)
const coverBytes=await readFile(path.join(out,'owned-cover.png'))
const cover='data:image/png;base64,'+coverBytes.toString('base64')
const preview=await fetch(origin,{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),index)
const {version}=JSON.parse(await readFile('package.json','utf8'))
const mod=process.env.KINORA_BROWSER_TOOLS
const {chromium}=await import(pathToFileURL(path.join(mod,'playwright-core/index.mjs')))
const engine=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(mod,'@sparticuz/chromium/build/esm/index.js')))).default
const bin=engine?.default??engine
const browser=await chromium.launch({headless:true,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin?.args.filter(a=>a!=='--single-process')})
const artist='Authored Indigo Quartet', album='Cobalt Sessions', title='First Flight'
const north='Owned North Music Folder', south='Owned South Music Folder'
const directory='Authored Music Reference Directory'
const owned=[
 {id:'la_south24201',libraryId:'south242',title,artist,album,trackNumber:1,durationSecs:12,format:'wav',hz:393},
 {id:'la_north24202',libraryId:'north242',title:'Second Light',artist,album,trackNumber:2,durationSecs:14,format:'wav',hz:421},
 {id:'la_north24201',libraryId:'north242',title,artist,album,trackNumber:1,durationSecs:16,format:'wav',hz:263},
]
const src=id=>'http://kstream.localhost/local/'+id+'/stream'
function wave(duration,hz) {
 const n=duration*12000,b=Buffer.alloc(44+n*2)
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8)
 b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(12000,24)
 b.writeUInt32LE(24000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34)
 b.write('data',36);b.writeUInt32LE(n*2,40)
 for(let i=0;i<n;i++)b.writeInt16LE(Math.round(1400*Math.sin(i*2*Math.PI*hz/12000)),44+i*2)
 return b
}
const media=new Map(owned.map(track=>[src(track.id),{id:track.id,bytes:wave(track.durationSecs,track.hz)}]))
await mkdir(out,{recursive:true})
const observations=[]
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||w===widthOnly)){
  const context=await browser.newContext({viewport:{width,height},hasTouch:width===390,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const requests=[],outside=[],errors=[]
   await context.route('**/*',async route=>{
    const request=route.request(), url=request.url(), parsed=new URL(url)
    const asset=media.get(url)
    if(asset){
     const bytes=asset.bytes, range=request.headers().range
     const m=range?.match(/^bytes=(\d+)-(\d*)$/)
     const headers={'Content-Type':'audio/wav','Accept-Ranges':'bytes','Access-Control-Allow-Origin':ui,'Cache-Control':'no-store'}
     if(request.method()==='HEAD')return route.fulfill({status:200,headers:{...headers,'Content-Length':String(bytes.length)}})
     const start=Number(m?.[1]??0),end=Math.min(bytes.length-1,Number(m?.[2]||bytes.length-1))
     if((range&&!m)||end<start)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+bytes.length}})
     if(m)headers['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length
     const body=bytes.subarray(start,end+1)
     requests.push({id:asset.id,start,end,bytes:body.length,hash:sha(body)})
     return route.fulfill({status:m?206:200,headers,body})
    }
    if(parsed.origin===ui)return route.fulfill({response:await route.fetch({url:origin.origin+parsed.pathname+parsed.search})})
    if(parsed.protocol==='data:'||url.startsWith('blob:'+ui+'/'))return route.continue()
    outside.push({origin:parsed.origin,kind:request.resourceType()})
    return route.abort()
   })
   await context.addInitScript(({version,owned,north,south,directory,ui,cover,coverSize})=>{
    if(location.origin!==ui)return
    const put=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
    if(!localStorage.getItem('kinora.version.v1'))localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',soundFeedback:false,refreshSchedule:'manual',contextualGuidance:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['music'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false})
    const resource={id:'music-dir242',name:directory,description:'An authored reference, not an audio file.',category:'music',
     subcategory:'music-metadata-apis',provider:'Authored directory',dateDiscovered:'2026-01-01',lastVerified:'Not checked',
     url:'https://music-directory-242.fixture.invalid/',resourceType:'api',verificationStatus:'discovered',provides:'Reference only',
     supportedByKinora:false,tags:['personal','directory']}
    put('kinora.personalMediaLibrary.v1',{version:1,items:{[resource.id]:{resourceId:resource.id,addedAt:1,isFavourite:false,enabled:true}},customResources:{[resource.id]:resource},lastUpdated:1})
    put('kinora.custom_artwork.v1',{'audio:la_north24201':{id:'authored-cover',contentId:'audio:la_north24201',title:'First Flight',artworkType:'album-artwork',aspectRatio:'1:1',dataUrl:cover,fileName:'owned-cover.png',fileSize:coverSize,width:96,height:96,mimeType:'image/png',assignedAt:1,updatedAt:1}})
    const libraries=[['north242',north],['south242',south]].map(([id,name])=>({id,name,mediaType:'music',folders:['/authored-only/'+id],lastScannedAt:1,autoScan:false,scanIntervalHours:24}))
    const held=new URL(location.href).searchParams.has('play')&&new URL(location.href).searchParams.has('folder')
    const trace=window.music242={pending:null,reads:0,unapproved:[],events:[],release(){ const ready=trace.pending; trace.pending=null; ready(libraries) }}
    document.addEventListener('playing',e=>{if(e.target instanceof HTMLAudioElement)trace.events.push({src:e.target.currentSrc,trusted:e.isTrusted})},true)
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
     async invoke(cmd){
      switch(cmd){
       case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
       case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0}
       case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
       case 'get_local_libraries':
        if(held)return new Promise(resolve=>{trace.pending=resolve})
        return libraries
       case 'get_local_media_catalogue':
        trace.reads++
        return{movies:[],series:[],totalMediaBytes:0,music:owned.map(({hz,...track})=>track)}
       case 'check_local_media_changes':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
       case 'plugin:event|listen':return 1
       default:
        if(/(?:open_stream|open_local_media_stream|scan_local_library|fetch_feed_xml|save_local_library|delete_local_library)/.test(cmd)){
         trace.unapproved.push(cmd)
         throw Error('Only authored opaque media handles are served.')
        }
        return null
      }
     }
    }
   },{version,owned,north,south,directory,ui,cover,coverSize:coverBytes.length})
   const p=await context.newPage()
   p.setDefaultTimeout(9000)
   p.on('pageerror',error=>errors.push(error.message))
   const action=loc=>width===390?loc.tap():loc.press('Enter')
   const panel=p.getByRole('region',{name:'Local Music',exact:true})
   const bar=p.getByRole('complementary',{name:'Audio Playback Bar',exact:true})
   const button=(name,inPanel=panel)=>inPanel.getByRole('button',{name,exact:true})
   const shot=label=>p.screenshot({path:path.join(out,width+'-242-'+label+'.png'),animations:'disabled'})
   const decoded=async track=>{
    await p.waitForFunction(({url,duration})=>{
     const a=document.querySelector('aside.audio-player-bar audio')
     return a?.currentSrc===url&&!a.paused&&a.currentTime>.35&&Math.abs(a.duration-duration)<.05&&
       a.webkitAudioDecodedByteCount>0&&window.music242.events.some(e=>e.src===url&&e.trusted)
    },{url:src(track.id),duration:track.durationSecs})
    const request=requests.find(entry=>entry.id===track.id)
    assert.ok(request&&request.bytes>44)
    const bytes=media.get(src(track.id)).bytes
    assert.equal(request.hash,sha(bytes.subarray(request.start,request.end+1)))
    return p.evaluate(()=>{const a=document.querySelector('aside.audio-player-bar audio');return{time:a.currentTime,duration:a.duration,decodedBytes:a.webkitAudioDecodedByteCount}})
   }
   const beforeBrowse=requests.length
   await p.goto(ui+'/search?q=First+Flight')
   const exact=p.locator('a[data-result][href*="play=la_north24201"] img')
   const sibling=p.locator('a[data-result][href*="play=la_south24201"]')
   await exact.waitFor({state:'attached'})
   await sibling.waitFor({state:'attached'})
   const searchArt=await exact.evaluate(async (img,data)=>{await img.decode();return {exact:img.currentSrc===data,width:img.naturalWidth,height:img.naturalHeight}},cover)
   assert.deepEqual(searchArt,{exact:true,width:96,height:96})
   assert.equal(await sibling.locator('img').count(),0)
   await p.goto(ui+'/library?tab=artwork')
   await action(p.getByRole('button',{name:/^Upload & Assign Artwork/}))
   const dlg=p.getByRole('dialog')
   const add=dlg.getByRole('button',{name:'Select image file or drag and drop'})
   const ready=p.waitForEvent('filechooser')
   await action(add)
   const file=await ready
   const custom=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=128;c.height=128;const g=c.getContext('2d');g.fillStyle='#b81856';g.fillRect(0,0,128,128);g.fillStyle='#6ae4cb';g.fillRect(17,31,55,52);return c.toDataURL('image/png')})
   assert.notEqual(custom,cover)
   await file.setFiles({name:'authored-album.png',mimeType:'image/png',buffer:Buffer.from(custom.split(',')[1],'base64')})
   await dlg.getByText('authored-album.png',{exact:true}).waitFor()
   await action(dlg.getByRole('button',{name:/^Album Cover/}))
   const picker=dlg.getByRole('combobox',{name:'Choose a local album'})
   await picker.waitFor()
   const key=library=>'album:'+JSON.stringify([library,JSON.stringify([artist.toLowerCase(),album.toLowerCase()])])
   assert.match(await picker.locator('option').filter({hasText:north}).textContent(),/Owned North/)
   await picker.selectOption(key('north242'))
   await action(dlg.getByRole('button',{name:'Save & Assign Artwork',exact:true}))
   await dlg.waitFor({state:'hidden'})
   const persisted=async()=>p.evaluate(()=>JSON.parse(localStorage.getItem('kinora.custom_artwork.v1')))
   const stored=await persisted()
   assert.equal(stored[key('north242')].dataUrl,custom);assert.equal(stored[key('north242')].artworkType,'album-artwork')
   assert.ok(!stored[key('south242')]);assert.equal(stored['audio:la_north24201'].dataUrl,cover)
   await p.goto(ui+'/music')
   await button('Artists').waitFor()
   await action(button('Artists'))
   const artistButton=button('Browse artist '+artist)
   await artistButton.waitFor()
   await action(artistButton)
   await panel.getByRole('heading',{name:artist,exact:true}).waitFor({state:'attached'})
   const northAlbum=button('Browse album '+album+' by '+artist+' from '+north)
   const southAlbum=button('Browse album '+album+' by '+artist+' from '+south)
   await northAlbum.waitFor()
   await southAlbum.waitFor()
   const albumImage=(control)=>control.locator('xpath=ancestor::li[1]').locator('.local-music-album-cover')
   const getImage=async img=>img.evaluate(async(i)=>{await i.decode();const r=i.getBoundingClientRect();return {src:i.currentSrc,width:i.naturalWidth,height:i.naturalHeight,ratio:r.width/r.height,fit:getComputedStyle(i).objectFit}})
   assert.deepEqual(await getImage(albumImage(northAlbum)),{src:custom,width:128,height:128,ratio:1,fit:'contain'})
   assert.equal(await albumImage(southAlbum).count(),0)
   assert.equal(await panel.getByText(directory,{exact:true}).count(),0)
   assert.equal(await bar.count(),0)
   assert.equal(requests.length,beforeBrowse,'artist and album browsing must not tune any audio')
   await action(northAlbum)
   await panel.getByRole('heading',{name:album,exact:true}).waitFor({state:'attached'})
   const trackRows=panel.locator('ul.local-music-tracks li strong')
   assert.deepEqual(await trackRows.allTextContents(),['1. '+title,'2. Second Light'])
   const albumArtCount=await panel.locator('img').count()
   const detailArt=await getImage(panel.locator('.local-music-browse .local-music-album-cover'))
   assert.deepEqual(detailArt,{src:custom,width:128,height:128,ratio:1,fit:'contain'})
   await action(button('Play '+title))
   const albumTrack=await decoded(owned[2])
   await shot('owned-north-album-track')
   await p.goto(ui+'/music'); await action(button('Albums')); await northAlbum.waitFor()
   assert.equal((await getImage(albumImage(northAlbum))).src,custom)
   await p.goto(ui+'/library?tab=artwork')
   const card=p.locator('.artwork-card').filter({has:p.getByRole('heading',{name:album,exact:true})})
   await action(card.getByRole('button',{name:'Restore Auto',exact:true}))
   await card.waitFor({state:'detached'})
   const remaining=await persisted()
   assert.ok(!remaining[key('north242')]);assert.equal(remaining['audio:la_north24201'].dataUrl,cover)
   await p.goto(ui+'/music'); await action(button('Albums')); await northAlbum.waitFor()
   assert.equal(await albumImage(northAlbum).count(),0)
   console.log(JSON.stringify({width,localAlbumAssign:true,exactSiblingIsolation:true,decoded128:true,retainOnReload:true,restoreOwnerOnly:true}))
   assert.deepEqual(await p.evaluate(()=>window.music242.unapproved),[])
   assert.deepEqual(errors,[])
   assert.deepEqual(outside.filter(entry=>entry.kind!=='image'),[])
   observations.push({width,searchArt,albumArtCount,albumTrack,requests,blockedImages:outside.length})
  } finally {await context.close()}
 }
} finally {await browser.close();server.httpServer.close()}
const report={scope:'Actual Music route/artist/album/track browser, authored byte decoder, native catalogue IPC shaped only',revision,source,index,artSha256:sha(coverBytes),observations}
await writeFile(path.join(out,'259-album-artwork-proof.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
