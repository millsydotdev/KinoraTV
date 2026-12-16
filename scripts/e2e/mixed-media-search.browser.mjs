#!/usr/bin/env node
// #241/S05.6 closeout: actual mixed Search card owner/counts and its three exact media handoffs.
// Disposable browser fixture, real imported TXT and PCM. Local & podcast native leaves are fixture-controlled.
import { subscribePodcastThroughSources } from './fixtures/podcast-source-navigation.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
const preview=new URL(process.env.KINORA_E2E_ORIGIN||'http://127.0.0.1:4191').origin
assert.equal(new URL(preview).hostname,'127.0.0.1')
const tools=path.resolve(process.env.KINORA_BROWSER_TOOLS||'../.kinora-browser-tools/node_modules')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const launch=async()=>chromium.launch({executablePath:process.env.KINORA_CHROMIUM||await bin.executablePath(),args:bin?.args,headless:true})
const ui='http://tauri.localhost'
const version=JSON.parse(readFileSync('package.json','utf8')).version
const only=Number(process.env.KINORA_E2E_WIDTH||0)
assert.ok([0,1440,390].includes(only))
const lyricsMode=process.env.KINORA_158_LYRICS_MODE
const discoveryMode=process.env.KINORA_263_AUDIO_BOOKS==='1'
if(discoveryMode){
 const sha=data=>createHash('sha256').update(data).digest('hex')
 assert.ok([1440,390].includes(only))
 const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
 assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
 const delta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
 assert.equal(delta,process.env.KINORA_263_AUDIO_BOOKS_DELTA??sha(''))
 const response=await fetch(preview+'/discover',{redirect:'error'})
 assert.equal(response.status,200)
 assert.equal(sha(Buffer.from(await response.arrayBuffer())),sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html'))))
}
const fixtureDuration=lyricsMode?45:12
const token='AuditGem'
const episode='AuditGem Audio Dispatch',track='AuditGem River Sessions',book='AuditGem Field Book',directory='AuditGem Publisher Directory'
const artist='Unmatched Stone Quartet',album='Distinct Cobalt Record'
const feed='https://mixed-search.fixture.invalid/dispatch.xml',enclosure='https://mixed-search.fixture.invalid/dispatch.wav'
const local='http://kstream.localhost/local/la_auditgem/stream',pod='http://kstream.localhost/24124124124124124124124124124124'
const xml='<rss version="2.0"><channel><title>Scoped Dispatches</title><description>Authored local audio</description><author>Fixture Announcer</author>'+
  '<item><title>'+episode+'</title><guid isPermaLink="false">audit-gem-draft-only</guid><enclosure url="'+enclosure+'" type="audio/wav"/></item></channel></rss>'
function wave(hz){
  const n=fixtureDuration*12000,q=Buffer.alloc(44+n*2)
  q.write('RIFF');q.writeUInt32LE(q.length-8,4);q.write('WAVEfmt ',8)
  q.writeUInt32LE(16,16);q.writeUInt16LE(1,20);q.writeUInt16LE(1,22)
  q.writeUInt32LE(12000,24);q.writeUInt32LE(24000,28);q.writeUInt16LE(2,32);q.writeUInt16LE(16,34)
  q.write('data',36);q.writeUInt32LE(n*2,40)
  for(let i=0;i<n;i++)q.writeInt16LE(Math.round(1400*Math.sin(i*2*Math.PI*hz/12000)),44+i*2)
  return q
}
const bytes = new Map([[local,wave(251)],[pod,wave(389)]])
const marker='The carved indigo map lay safely beneath the compass.'
const text=Buffer.from('Chapter 1: Morning Survey\n\n'+marker+'\n\nChapter 2: Another Survey\n\nNothing was missing.')

async function scenario(width){
  const b=await launch()
  const context=await b.newContext({viewport:{width,height:width===390?844:900},hasTouch:width===390,reducedMotion:!lyricsMode||lyricsMode==='os'?'reduce':'no-preference',serviceWorkers:'block'})
  const mediaRequests=[]
  try{
    await context.route('**/*',async r=>{
      const url=r.request().url(), parsed=new URL(url)
      if(bytes.has(url)){
        const media=bytes.get(url)
        const range=r.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)
        const start=Number(range?.[1]||0),end=Math.min(media.length-1,Number(range?.[2]||media.length-1))
        const headers={'Content-Type':'audio/wav','Accept-Ranges':'bytes','Access-Control-Allow-Origin':ui}
        if(end<start)return r.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+media.length}})
        if(range)headers['Content-Range']='bytes '+start+'-'+end+'/'+media.length
        mediaRequests.push([url,r.request().method()])
        if(r.request().method()==='HEAD')return r.fulfill({status:200,headers:{...headers,'Content-Length':String(media.length)}})
        return r.fulfill({status:range?206:200,headers,body:media.subarray(start,end+1)})
      }
      if(parsed.origin===ui)return r.fulfill({response:await r.fetch({url:preview+parsed.pathname+parsed.search})})
      return r.abort()
    })
    await context.addInitScript(({version,feed,enclosure,xml,track,artist,album,directory,pod,lyricsMode,fixtureDuration})=>{
      const seed=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
      seed('kinora.profiles.v1',[{id:'default',name:'Mixed Search Fixture',avatarColor:'#b6384e',avatarIcon:'user',isKids:false,createdAt:1}])
      seed('kinora.prefs.v2',{demoMode:false,reduceMotion:lyricsMode==='app'})
      seed('kinora.onboarding.v2',{
        version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],
        unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false,
      })
      seed('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
      const external='https://mixed-search.fixture.invalid/archive'
      const resource={
        id:'mixed-demo-archive',name:directory,description:'A publisher directory, not a media entry.',
        category:'archives',subcategory:'catalogues',provider:'Fixture Publisher','dateDiscovered':'2026-01-01',lastVerified:'2026-01-01',
        url:external,discoveryUrl:external,resourceType:'archive',verificationStatus:'discovered',provides:'Directory',
        supportedByKinora:false,tags:['personal','directory'],
      }
      seed('kinora.personalMediaLibrary.v1',{version:1,items:{[resource.id]:{resourceId:resource.id,addedAt:1,isFavourite:false,enabled:true}},customResources:{[resource.id]:resource},lastUpdated:1})
      window.__mixed241={requests:[]}
      window.isTauri=true
      window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
      const library='auditgem-music-folder'
      window.__TAURI_INTERNALS__={
        metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},
        transformCallback(){return 0},unregisterCallback(){},convertFileSrc:s=>s,
        async invoke(cmd,args={}){
          if(cmd==='app_info')return{version,os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
          if(cmd==='get_platform_mode')return{mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
          if(cmd==='load_sources')return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
          if(cmd==='dvr_get_recordings'||cmd==='dvr_get_rules'||cmd==='get_downloads')return[]
          if(cmd==='get_local_libraries')return[{id:library,name:'Authored permanent music folder',folders:['/fixture/local-music'],mediaType:'music',lastScannedAt:1,autoScan:false,scanIntervalHours:24}]
          if(cmd==='get_local_media_catalogue')return{movies:[],series:[],totalMediaBytes:0,music:[{
            id:'la_auditgem',libraryId:library,title:track,artist,album,trackNumber:1,durationSecs:fixtureDuration,format:'wav',
          }]}
          if(cmd==='load_podcast_profile')return sessionStorage.getItem('fixture-241-vault:'+args.profileId)
          if(cmd==='save_podcast_profile'){sessionStorage.setItem('fixture-241-vault:'+args.profileId,args.data);return null}
          if(cmd==='fetch_feed_xml'){
            if(args.url!==feed)throw Error('Unexpected disposable feed request')
            return xml
          }
          if(cmd==='open_stream'){
            window.__mixed241.requests.push(args.url)
            if(args.url!==enclosure)throw Error('Unexpected fixture playback request')
            return{url:pod,session:1,format:'direct'}
          }
          return null
        }
      }
    },{version,feed,enclosure,xml,track,artist,album,directory,pod,lyricsMode,fixtureDuration})
    const p=await context.newPage()
    const action=loc=>width===390?loc.tap():loc.press('Enter')
    const fileAction=loc=>width===390?loc.tap():loc.click()
    if(lyricsMode){
      const mode=lyricsMode;
      assert.ok(['app','os','normal'].includes(mode));
      await p.goto(ui+'/music?play=la_auditgem');
      await p.waitForFunction(src=>{
        const a=document.querySelector('aside.audio-player-bar audio');
        if(!(a?.currentSrc===src&&!a.paused&&a.currentTime>.35&&a.webkitAudioDecodedByteCount>0))return false;
        window.lyricFixtureAudio=a;
        return true;
      },local);
      assert.equal(await p.evaluate(()=>document.documentElement.dataset.motion==='reduce'),mode!=='normal')
      const opener=width===390?p.getByRole('button',{name:'Open Now Playing: '+track,exact:true}):p.getByRole('button',{name:'Expand Now Playing Visualizer',exact:true});
      await action(opener);
      if(width===390)await action(p.getByText('Listening tools',{exact:true}));
      await action(p.getByRole('tab',{name:'Lyrics',exact:true}));
      const region=p.getByRole('region',{name:'Synchronized Lyrics',exact:true});
      await p.evaluate(()=>{
        const native=Element.prototype.scrollIntoView;
        window.lyricFixtureScroll=[];
        Element.prototype.scrollIntoView=function(options){
          const scroll=this.closest('.lyrics-scroll-body');
          if(!scroll||this.textContent.trim()!=='Final timed line')return Reflect.apply(native,this,[options]);
          const record={requested:options?.behavior,start:scroll.scrollTop,frames:[],audioTime:window.lyricFixtureAudio.currentTime,
            active:document.activeElement};
          window.lyricFixtureScroll.push(record);
          const result=Reflect.apply(native,this,[options]);
          const until=performance.now()+700;
          function observe(t){
            record.frames.push(scroll.scrollTop);
            if(t<until)requestAnimationFrame(observe);
            else{record.sameFocus=record.active===document.activeElement;delete record.active;record.done=true;}
          }
          requestAnimationFrame(observe);
          return result;
        };
      });
      const chosen=p.waitForEvent('filechooser');
      await fileAction(region.getByRole('button',{name:'Load LRC',exact:true}));
      const lines=['[00:00.00]Opening lyric',...Array.from({length:54},(_,i)=>'[00:20.00]Authored chorus '+i)];
      lines.push('[00:20.00]Final timed line');
      await (await chosen).setFiles({name:'owned-motion-probe.lrc',mimeType:'text/plain',buffer:Buffer.from(lines.join('\n'))});
      await region.getByRole('button',{name:'Final timed line',exact:true}).waitFor();
      await p.waitForFunction(()=>window.lyricFixtureScroll.some(r=>r.done),null,{timeout:27000});
      const record=await p.evaluate(()=>window.lyricFixtureScroll.find(r=>r.done));
      assert.ok(record.audioTime>=19.7&&record.audioTime<23);
      assert.ok(record.sameFocus);
      assert.ok(Math.abs(record.frames.at(-1)-record.start)>120,'fixture must exercise real travel');
      const expected=mode==='normal'||process.env.KINORA_158_LYRICS_BASELINE==='1'?'smooth':'instant';
      assert.equal(record.requested,expected);
      if(expected==='instant')assert.ok(Math.abs(record.frames[0]-record.frames.at(-1))<=1);
      await p.waitForFunction(src=>{
        const audio=window.lyricFixtureAudio;
        return audio?.isConnected&&audio.currentSrc===src&&!audio.paused&&audio.currentTime>20.5;
      },local);
      console.log(JSON.stringify({scope:'158-lyrics-motion',mode,width,record}));
      return;
    }
    await p.goto(ui+'/books')
    const chooserPromise=p.waitForEvent('filechooser')
    await fileAction(p.getByRole('button',{name:'Open a local book',exact:true}))
    const chooser=await chooserPromise
    await chooser.setFiles({name:book+'.txt',mimeType:'text/plain',buffer:text})
    let reader=p.getByRole('dialog',{name:/^Reading: .*AuditGem Field Book/})
    await reader.getByText(marker,{exact:true}).waitFor()
    await action(reader.getByRole('button',{name:'Close reader',exact:true}))
    await reader.waitFor({state:'hidden'})
    await p.goto(ui+'/podcasts')
    await subscribePodcastThroughSources(p,action,feed)
    await p.getByRole('button',{name:'Play '+episode,exact:true}).waitFor()
    if(discoveryMode){
      const decoder=src=>p.waitForFunction(src=>{
        const a=document.querySelector('aside.audio-player-bar audio')
        return a?.currentSrc===src && !a.paused && a.currentTime>.35 && a.webkitAudioDecodedByteCount>0
      },src)
      const cards=p.locator('[data-rail-id="discover-owned-media"]')
      const item=prefix=>cards.getByRole('link',{name:new RegExp('^'+prefix+',')})
      const filter=name=>p.getByRole('tab',{name,exact:true})
      await p.goto(ui+'/discover',{waitUntil:'domcontentloaded'})
      await action(filter('Audio'))
      await item(track).waitFor()
      await item(episode).waitFor()
      assert.equal(await item(book).count(),0)
      assert.equal(await item(directory).count(),0)
      assert.equal(await item(track).getAttribute('href'),'/music?play=la_auditgem')
      assert.match(await item(episode).getAttribute('href'),/^\/podcasts\?play=/)
      assert.deepEqual(mediaRequests,[],'Browsing audio cards must not tune a decoder')
      await action(item(episode))
      await p.waitForURL(url=>url.pathname==='/podcasts')
      await decoder(pod)
      assert.deepEqual(await p.evaluate(()=>window.__mixed241.requests),[enclosure])
      await p.goBack()
      await item(track).waitFor()
      assert.equal(await filter('Audio').getAttribute('aria-selected'),'true')
      await action(item(track))
      await p.waitForURL(url=>url.pathname==='/music')
      await decoder(local)
      assert.ok(mediaRequests.some(([url,method])=>url===local&&method==='GET'))
      await action(p.getByRole('complementary',{name:'Audio Playback Bar',exact:true}).getByRole('button',{name:'Pause audio',exact:true}))
      await p.waitForFunction(()=>document.querySelector('aside.audio-player-bar audio')?.paused===true)
      await p.goBack()
      await item(track).waitFor()
      await action(filter('Books'))
      await item(book).waitFor()
      assert.equal(await item(track).count(),0)
      assert.equal(await item(directory).count(),0)
      assert.match(await item(book).getAttribute('href'),/^\/books\?open=/)
      const beforeBooks=mediaRequests.length
      await action(item(book))
      await p.waitForURL(url=>url.pathname==='/books')
      reader=p.getByRole('dialog',{name:/^Reading: .*AuditGem Field Book/})
      await reader.getByText(marker,{exact:true}).waitFor()
      await action(reader.getByRole('button',{name:'Close reader',exact:true}))
      await reader.waitFor({state:'hidden'})
      await p.goBack()
      await item(book).waitFor()
      assert.equal(await filter('Books').getAttribute('aria-selected'),'true')
      assert.equal(mediaRequests.length,beforeBooks,'Reading must not admit an audio transport')
      console.log(JSON.stringify({width,discoverAudioAndBooks:true,exactPodcastDecoded:true,exactLocalTrackDecoded:true,actualSavedBookReopened:true,typeAndBackStateRetained:true,directoriesNeverTuned:true}))
      return
    }
    const groups={episodes:'Episodes',audio:'Music',books:'Books',resources:'Media Resources'}
    const titles={episodes:episode,audio:track,books:book,resources:directory}
    const result=(group,title=titles[group])=>p.locator('section[aria-labelledby="group-'+group+'"] a[data-result]').filter({hasText:title})
    const query=async(q)=>{
      await p.goto(ui+'/search')
      const field=p.getByRole('searchbox',{name:'Search the catalogue and guide',exact:true})
      await field.fill(q)
      await field.press('Enter')
    }
    const mixed=async()=>{
      await query(token)
      for(const id of Object.keys(groups))await result(id).waitFor()
      const group=p.getByRole('group',{name:'Result type',exact:true})
      await group.getByRole('button',{name:'All 4',exact:true}).waitFor()
      assert.equal(await p.locator('.result-group').count(),4)
      for(const [id,name] of Object.entries(groups)){
        const chip=group.getByRole('button',{name:name+' 1',exact:true})
        await action(chip)
        await p.waitForFunction((id)=>new URL(location.href).searchParams.get('type')===id &&
          document.querySelectorAll('.result-group').length===1,id)
        await result(id).waitFor()
        assert.equal(await p.locator('.result-group').count(),1)
        assert.equal(await p.locator('.result-group a[data-result]').count(),1)
        await action(group.getByRole('button',{name:'All 4',exact:true}))
        await p.waitForFunction(()=>!new URL(location.href).searchParams.has('type') &&
          document.querySelectorAll('.result-group').length===4)
      }
      assert.deepEqual(await p.evaluate(()=>window.__mixed241.requests),[])
      assert.equal(await p.getByRole('complementary',{name:'Audio Playback Bar',exact:true}).count(),0)
    }
    await mixed()
    assert.equal(await result('resources').getAttribute('href'),'/archives')
    await action(result('resources'))
    await p.waitForURL(url=>url.pathname==='/archives')
    assert.deepEqual(mediaRequests,[],'directory View must not start media or resolve feed')
    await query(token)
    await action(result('books'))
    await p.waitForURL(url=>url.pathname==='/books'&&url.searchParams.has('open'))
    reader=p.getByRole('dialog',{name:/^Reading: .*AuditGem Field Book/})
    await reader.getByText(marker,{exact:true}).waitFor()
    await action(reader.getByRole('button',{name:'Close reader',exact:true}))
    await reader.waitFor({state:'hidden'})
    const decode=src=>p.waitForFunction(src=>{
      const a=document.querySelector('aside.audio-player-bar audio')
      return a?.currentSrc===src && !a.paused && a.currentTime>.35 && a.webkitAudioDecodedByteCount>0
    },src)
    await query(token)
    await action(result('episodes'))
    await p.waitForURL(url=>url.pathname==='/podcasts')
    await decode(pod)
    assert.deepEqual(await p.evaluate(()=>window.__mixed241.requests),[enclosure])
    await query(artist)
    await result('audio').waitFor()
    await query(album)
    await result('audio').waitFor()
    const href=await result('audio').getAttribute('href')
    assert.equal(href,'/music?play=la_auditgem')
    await action(result('audio'))
    await p.waitForURL(url=>url.pathname==='/music')
    await decode(local)
    assert.deepEqual(await p.evaluate(()=>window.__mixed241.requests),[],'local stream must not use the external podcast transport')
    assert.ok(mediaRequests.some(([url,method])=>url===pod&&method==='GET'))
    assert.ok(mediaRequests.some(([url,method])=>url===local&&method==='GET'))
    console.log(JSON.stringify({width,mixedTypes:Object.keys(groups),actualReopenedText:true,exactPodcastDecoded:true,exactLocalTrackDecoded:true,artistAndAlbumTerms:true,directoryDidNotStartATransport:true}))
  }finally{try{await context.unrouteAll({behavior:'wait'});await context.close()}finally{await b.close()}}
}
for(const width of [1440,390])if(!only||width===only)await scenario(width)
