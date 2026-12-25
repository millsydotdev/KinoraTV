// #090 actual native Download queue, three separate disposable app processes.
// No mocking, user paths, provider credentials, external media, installation or disk filling.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'

const titles={resume:'Owned resume 090',cancel:'Owned cancel 090',retained:'Owned retained 090',retry:'Owned retry 090'}
const S='http://127.0.0.1:18765'
const filename=key=>'download-090-'+key+'.wav'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const aria=label=>'button[aria-label='+JSON.stringify(label)+']'
const wave=(frequency)=>{
  // Original synthetic tone for decoder/byte acceptance, not copyrighted music.
  const rate=12000,samples=rate*65,bytes=Buffer.alloc(44+samples*2)
  bytes.write('RIFF',0);bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8)
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22)
  bytes.writeUInt32LE(rate,24);bytes.writeUInt32LE(rate*2,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34)
  bytes.write('data',36);bytes.writeUInt32LE(samples*2,40)
  for(let i=0;i<samples;i++)bytes.writeInt16LE(Math.round(1800*Math.sin(2*Math.PI*frequency*i/rate)),44+2*i)
  return bytes
}

export async function runDownload090({phase,FX,go,until,js,jsAsync,pointerClickSel,pointerClickText,setValue,pressEscape,capture,wait,ok,note}) {
  const root=fs.realpathSync(process.env.KINORA_SMOKE_DIR)
  assert.equal(fs.realpathSync(FX),path.join(root,'fx'))
  assert.equal(fs.realpathSync(process.env.XDG_DATA_HOME),path.join(root,'env-download-090','data'))
  const evidence=path.join(root,'evidence')
  assert.equal(fs.realpathSync(evidence),evidence)
  const data=path.join(root,'env-download-090','data','io.github.millsydotdev.kinora','downloads')
  const stageFile=path.join(evidence,'download-090-stages.json')
  const marker=key=>path.join(FX,'download-090-'+key)
  const logFile=fs.realpathSync(process.env.KINORA_090_FIXTURE_LOG)
  assert.equal(logFile,path.join(root,'download-090-fixture.log'))
  assert.equal(process.env.KINORA_090_ISOLATED,'1')
  const expectedSHA=process.env.GITHUB_SHA
  assert.match(expectedSHA,/^[a-f0-9]{40}$/)
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),expectedSHA)
  const binary=fs.realpathSync(process.env.KINORA_090_NATIVE_BINARY)
  assert.equal(binary,fs.realpathSync('src-tauri/target/debug/kinora'))
  // Hash via a streaming tool to avoid loading a large debug executable into JS.
  const binarySHA=execFileSync('sha256sum',[binary],{encoding:'utf8'}).split(/\s+/)[0]
  assert.equal(binarySHA,process.env.KINORA_090_NATIVE_BINARY_SHA256)
  const manifest=fs.readFileSync(path.join(evidence,'identity.txt'),'utf8').split('\n')
  assert.ok(manifest.includes('Commit: '+expectedSHA)&&manifest.includes(binarySHA+'  src-tauri/target/debug/kinora'),'Missing exact native build identity')
  const appInfo=await jsAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('app_info',{}).then(value=>done({value})).catch(error=>done({error:String(error?.message||error)}))`)
  assert.equal(appInfo.error,undefined)
  const expectedData=path.dirname(data)
  assert.equal(appInfo.value?.commitHash,expectedSHA.slice(0,8))
  assert.equal(appInfo.value?.dataDir,expectedData)
  assert.equal(appInfo.value?.os,'linux')
  assert.equal(appInfo.value?.profile,'debug')
  assert.equal(fs.realpathSync(expectedData),expectedData)
  // Only inspect candidate processes with the actual Kinora executable name
  // and exact path. Do not read unrelated process environments or kill them.
  const candidates=[]
  for(const entry of fs.readdirSync('/proc')){
    if(!/^\d+$/.test(entry))continue
    const proc='/proc/'+entry
    try {
      if(fs.readFileSync(proc+'/comm','utf8').trim()!=='kinora')continue
      if(fs.statSync(proc).uid!==process.getuid())continue
      if(fs.readlinkSync(proc+'/exe')!==binary)continue
      const stat=fs.readFileSync(proc+'/stat','utf8')
      const startTicks=stat.slice(stat.lastIndexOf(')')+2).split(/\s+/)[19]
      assert.match(startTicks,/^\d+$/)
      const status=fs.readFileSync(proc+'/status','utf8')
      assert.match(status,/^NoNewPrivs:\s+1$/m)
      assert.match(status,/^CapEff:\s+0+$/m)
      assert.match(status,/^CapBnd:\s+0+$/m)
      candidates.push({pid:Number(entry),startTicks,networkNamespace:fs.readlinkSync(proc+'/ns/net'),noNewPrivs:true,effectiveCaps:'none',boundingCaps:'none'})
    }catch(error){if(error?.code!=='ENOENT'&&error?.code!=='ESRCH')throw error}
  }
  assert.equal(candidates.length,1,'Expected precisely one actual native binary process')
  const nativeNamespace=fs.readlinkSync('/proc/self/ns/net')
  assert.equal(candidates[0].networkNamespace,nativeNamespace,'Native app is not in the operator loopback namespace')
  const interfaces=execFileSync('ip',['-o','link','show'],{encoding:'utf8'}).trim().split('\n')
  assert.equal(interfaces.length,1)
  assert.match(interfaces[0],/^\d+: lo:/)
  assert.equal(execFileSync('ip',['route','show','default'],{encoding:'utf8'}).trim(),'')
  assert.equal(execFileSync('ip',['-6','route','show','default'],{encoding:'utf8'}).trim(),'')
  const identity={...candidates[0],commitHash:appInfo.value.commitHash,fullExpectedSHA:expectedSHA,binarySha256:binarySHA,dataDir:expectedData,buildManifestSHA256:sha(fs.readFileSync(path.join(evidence,'identity.txt'))),networkScope:'loopback-only',profile:appInfo.value.profile}
  fs.writeFileSync(path.join(evidence,phase+'-native-identity.json'),JSON.stringify(identity,null,2)+'\n',{flag:'wx'})
  note('090 exact native process',JSON.stringify({pid:identity.pid,commitHash:identity.commitHash,binarySha256:identity.binarySha256,networkNamespace:identity.networkNamespace}))
  const log=()=>fs.readFileSync(logFile,'utf8')
  const actualDownloads=async()=>{
    const r=await jsAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('get_downloads',{}).then(value=>done({value})).catch(error=>done({error:String(error?.message||error)}))`)
    assert.equal(r.error,undefined,'Actual native download inventory failed')
    assert.ok(Array.isArray(r.value))
    return r.value
  }
  const waitItem=async(key,predicate,ms=40000)=>{
    const deadline=Date.now()+ms
    while(Date.now()<deadline){
      const item=(await actualDownloads()).find(i=>i.title===titles[key])
      if(item&&predicate(item))return item
      await wait(150)
    }
    throw new Error('Timed out waiting for actual native '+key+' row: '+JSON.stringify((await actualDownloads()).find(i=>i.title===titles[key])))
  }
  const ownedFile=item=>{
    assert.match(item.id,/^dl-[0-9a-f]{12}$/)
    assert.equal(item.extension,'wav')
    const expected=path.join(data,item.id,'video.wav')
    assert.equal(item.filePath,expected)
    assert.equal(fs.realpathSync(path.dirname(expected)),path.dirname(expected))
    assert.equal(fs.realpathSync(expected),expected)
    assert.ok(fs.lstatSync(expected).isFile())
    return expected
  }
  const currentProfile=async()=>{
    const profile=await js("return localStorage.getItem('kinora.active_profile.v1')")
    assert.ok(typeof profile==='string'&&profile.length>0)
    assert(await js("return JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]').some(p=>p.id===arguments[0])",profile))
    return profile
  }
  const rowStatus=(key,status)=>until(`[...document.querySelectorAll('.download-row')].find(row=>row.querySelector('.download-title')?.textContent.trim()===${JSON.stringify(titles[key])})?.querySelector('.download-status-badge')?.textContent.trim()===${JSON.stringify(status)}`)
  const openDownloads=async()=>{
    await go('/library')
    const selector='.header-page-actions > button'
    assert(await until(`document.querySelector('${selector}')?.textContent.trim()==='Downloads'`),'Actual Library Downloads launcher missing')
    // Exact current Library page header action, not the toast's View Downloads.
    await pointerClickSel(selector)
    assert(await until("document.querySelector('dialog[open] .downloads-modal')"))
  }
  const openFeed=async()=>{
    await go('/podcasts')
    assert(await until("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Owned 090 download feed'))"))
    await pointerClickText('button','Owned 090 download feed')
    assert(await until("document.querySelector('dialog[open] [aria-label=\"Podcast Episodes\"]')"))
  }
  const closeFeed=async()=>{
    await pointerClickSel('dialog[open] button[aria-label="Close"]')
    assert(await until("!document.querySelector('dialog[open] [aria-label=\"Podcast Episodes\"]')"))
  }
  const queue=async(key)=>{
    await openFeed()
    await pointerClickSel(aria('Download '+titles[key]))
    assert(await waitItem(key,i=>['queued','downloading','completed','failed'].includes(i.status)))
    await closeFeed()
    await openDownloads()
  }
  const assertCompleted=(item,proof)=>{
    assert.equal(item.status,'completed')
    assert.equal(item.downloadedBytes,proof.size)
    assert.equal(item.totalBytes,proof.size)
    assert.equal(sha(fs.readFileSync(ownedFile(item))),proof.sha256)
  }
  const readProof=()=>{
    assert.equal(fs.realpathSync(stageFile),stageFile)
    const p=JSON.parse(fs.readFileSync(stageFile,'utf8'))
    assert.equal(p.profile,currentProfileValue)
    assert.equal(p.mode,'synthetic-authored-wav')
    const exits=fs.readFileSync(path.join(evidence,'download-090-process-exits.txt'),'utf8')
    for(const stage of p.stages){
      assert.notEqual(stage.identity.pid,identity.pid,'Fresh native process PID required')
      assert.equal(stage.identity.binarySha256,identity.binarySha256)
      assert.equal(stage.identity.fullExpectedSHA,identity.fullExpectedSHA)
      assert.equal(stage.identity.dataDir,identity.dataDir)
      assert.equal(stage.identity.networkNamespace,identity.networkNamespace)
      assert.ok(exits.includes(stage.phase+' pid='+stage.identity.pid+' exited=verified'))
      assert.ok(!fs.existsSync('/proc/'+stage.identity.pid),'Earlier native PID remains present')
    }
    for(const key of Object.keys(titles)){
      const file=path.join(FX,filename(key))
      assert.equal(fs.realpathSync(file),file)
      const bytes=fs.readFileSync(file)
      assert.equal(sha(bytes),p.fixtures[key].sha256)
      assert.equal(bytes.length,p.fixtures[key].size)
    }
    return p
  }
  assert(await until(`(()=>{const id=localStorage.getItem('kinora.active_profile.v1');return Boolean(id&&JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]').some(p=>p.id===id))})()`),'Committed active profile not available')
  const currentProfileValue=await currentProfile()

  if(phase==='download-090-start'){
    // Explicit, real first-run deferral in the new disposable owner.
    await go('/setup')
    assert(await until("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Set up later')"))
    await pointerClickText('button','Set up later')
    assert(await until("location.pathname==='/'"))
    assert.ok(!fs.existsSync(stageFile))
    assert.ok(!fs.existsSync(marker('offline'))&&!fs.existsSync(marker('retry-allowed')))
    assert.deepEqual(await actualDownloads(),[],'Expected independent fresh disposable native queue')
    const proof={mode:'synthetic-authored-wav',profile:currentProfileValue,fixtures:{},stages:[]}
    for(const [key,frequency] of Object.entries({resume:440,cancel:550,retained:330,retry:660})){
      const bytes=wave(frequency),file=path.join(FX,filename(key))
      fs.writeFileSync(file,bytes,{flag:'wx'})
      proof.fixtures[key]={sha256:sha(bytes),size:bytes.length}
    }
    const items=Object.entries(titles).map(([key,title])=>`<item><title>${title}</title><guid isPermaLink="false">090-${key}</guid><description>Original authored test audio</description><enclosure url="${S}/${filename(key)}" type="audio/wav" length="${proof.fixtures[key].size}"/></item>`)
    items.push(`<item><title>Owned adaptive 090</title><guid>090-adaptive</guid><enclosure url="${S}/download-090-adaptive.m3u8" type="audio/x-mpegurl"/></item>`)
    // Deliberately misleading audio MIME declared for a known acquisition
    // descriptor. It is not a real license or an admitted media download.
    items.push(`<item><title>Owned descriptor 090</title><guid>090-descriptor</guid><enclosure url="${S}/download-090-license%2Elcpl" type="audio/wav"/></item>`)
    fs.writeFileSync(path.join(FX,'download-090-feed.xml'),`<rss version="2.0"><channel><title>Owned 090 download feed</title><description>Authorized synthetic direct files</description>${items.join('')}</channel></rss>`,{flag:'wx'})
    // The real personal-media Discover form uses its own validation: a
    // text input with URL inputmode, not the playlist type=url field.
    await go('/sources')
    await go('/sources/add?kind=podcast')
    const feedInput='.page.add-source .add-form input[type="text"][inputmode="url"][placeholder="https://feeds.example.com/feed.xml"]'
    const feedMounted=await until(`(()=>{const input=document.querySelector(${JSON.stringify(feedInput)});return location.pathname==='/sources/add'&&new URLSearchParams(location.search).get('kind')==='podcast'&&document.querySelector('.steps [aria-current="step"]')?.textContent.includes('Discover')&&input?.closest('label')?.querySelector('span')?.textContent.trim()==='RSS Feed URL'&&!input.matches(':disabled')})()`)
    if(!feedMounted){
      // Record the actual failed route and control descriptors, never values.
      note('090 podcast form unavailable',JSON.stringify(await js(`return {path:location.pathname,kind:new URLSearchParams(location.search).get('kind'),step:document.querySelector('.steps [aria-current="step"]')?.textContent??null,inputs:[...document.querySelectorAll('.add-source input')].map(i=>({type:i.type,inputMode:i.inputMode,label:i.closest('label')?.querySelector('span')?.textContent??null,disabled:i.matches(':disabled')}))}`)))
      await capture('090-native-source-form-failure.png').catch(()=>{})
    }
    assert.ok(feedMounted,'Actual Podcast Discover RSS Feed URL control did not mount')
    const authoredFeed=S+'/download-090-feed.xml'
    await setValue(feedInput,authoredFeed)
    assert.equal(await js("return document.querySelector(arguments[0])?.value",feedInput),authoredFeed,'Exact authored URL in real Podcast form')
    await pointerClickText('button','Validate & Review')
    assert(await until("document.querySelector('.validate-status.is-ok')?.textContent.includes('Feed read successfully')",30000))
    const preview=await js("return document.querySelector('.validate-box')?.innerText")
    assert.ok(preview.includes('Owned 090 download feed')&&preview.includes('6 audio episodes found'),preview)
    await pointerClickText('button','Continue')
    await pointerClickText('button','Add Source')
    assert(await until("location.pathname==='/sources'"))
    await openFeed()
    for(const [name,reason] of [['Owned adaptive 090','Offline download unavailable for this playlist.'],['Owned descriptor 090','Protected or licensed-acquisition files are not supported for offline download.']]){
      const button=aria('Download '+name)
      assert(await until(`document.querySelector(${JSON.stringify(button)})?.disabled===true`))
      const actual=await js("return document.getElementById(document.querySelector(arguments[0]).getAttribute('aria-describedby'))?.textContent",button)
      assert.equal(actual,reason)
    }
    assert.deepEqual(await actualDownloads(),[])
    assert.ok(!log().includes('GET /download-090-adaptive.m3u8')&&!log().includes('GET /download-090-license'))
    await capture('090-native-unsupported.png')
    await closeFeed()
    await queue('retained')
    const retained=await waitItem('retained',i=>i.status==='completed')
    assertCompleted(retained,proof.fixtures.retained)
    assert(await rowStatus('retained','Completed'))
    const cap=await jsAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('get_download_storage_capacity',{}).then(done).catch(()=>done(null))`)
    assert.equal(cap?.status,'available','Actual owned download storage probe is unavailable')
    assert.ok(Number.isSafeInteger(cap.availableBytes)&&cap.availableBytes>=0&&cap.totalBytes>=cap.availableBytes)
    assert(await until("document.querySelector('.downloads-capacity-state')?.textContent.includes('available for downloads')"))
    await pointerClickSel('dialog[open] button[aria-label="Close"]')
    await queue('resume')
    await waitItem('resume',i=>i.status==='downloading'&&i.downloadedBytes>0)
    assert(await until(`(()=>{const n= document.querySelector('[aria-label="Download progress for Owned resume 090"]');return Number(n?.getAttribute('aria-valuenow'))>0&&Number(n?.getAttribute('aria-valuenow'))<100})()`))
    await capture('090-native-real-progress.png')
    await pointerClickSel(aria('Pause '+titles.resume))
    assert(await rowStatus('resume','Paused'))
    const paused=await waitItem('resume',i=>i.status==='paused'&&i.downloadedBytes>0&&i.downloadedBytes<proof.fixtures.resume.size)
    const partialBytes=fs.readFileSync(ownedFile(paused))
    assert.equal(partialBytes.length,paused.downloadedBytes)
    assert.equal(sha(partialBytes),sha(fs.readFileSync(path.join(FX,filename('resume'))).subarray(0,partialBytes.length)))
    const validator=fs.readFileSync(path.join(path.dirname(ownedFile(paused)),'.resume-etag'),'utf8')
    assert.equal(validator,'"fixture-090-download-090-resume"')
    proof.stages.push({phase,identity,paused:{id:paused.id,bytes:paused.downloadedBytes,sha256:sha(partialBytes),validator},retained:retained.id,capacity:cap})
    fs.writeFileSync(stageFile,JSON.stringify(proof,null,2))
    await capture('090-native-paused.png')
    ok('genuine source admission, unsupported controls, actual downloaded bytes and durable pause',true)
  }

  if(phase==='download-090-resume'){
    const proof=readProof(), prior=proof.stages[0]
    assert.equal(proof.stages.length,1)
    assert.equal(prior.phase,'download-090-start')
    await openDownloads()
    const paused=await waitItem('resume',i=>i.status==='paused')
    assert.equal(paused.id,prior.paused.id)
    assert.equal(paused.downloadedBytes,prior.paused.bytes)
    assert.equal(sha(fs.readFileSync(ownedFile(paused))),prior.paused.sha256)
    assert(await rowStatus('resume','Paused'))
    assertCompleted(await waitItem('retained',i=>i.status==='completed'),proof.fixtures.retained)
    await pointerClickSel(aria('Resume download '+titles.resume))
    const completed=await waitItem('resume',i=>i.status==='completed')
    assertCompleted(completed,proof.fixtures.resume)
    assert(await rowStatus('resume','Completed'))
    assert.ok(log().includes(`090-WAV /download-090-resume.wav range='bytes=${prior.paused.bytes}-' if_range='"${prior.paused.validator.slice(1,-1)}"' status=206 start=${prior.paused.bytes}`),'Actual Range/If-Range endpoint proof missing')
    await capture('090-native-restarted-completed.png')
    await pointerClickSel('dialog[open] button[aria-label="Close"]')
    await queue('cancel')
    const active=await waitItem('cancel',i=>i.status==='downloading'&&i.downloadedBytes>0)
    const partial=ownedFile(active)
    await pointerClickSel(aria('Cancel '+titles.cancel))
    assert(await until("document.querySelector('[role=group][aria-label=\"Confirm cancelling download\"]')"))
    assert.equal(await js("return document.activeElement?.textContent.trim()"),'Keep download')
    await pointerClickText('button','Cancel and discard')
    const cancelled=await waitItem('cancel',i=>i.status==='cancelled'&&i.downloadedBytes===0&&i.filePath===null&&!i.errorMessage)
    assert(await rowStatus('cancel','Cancelled'))
    assert.equal(fs.existsSync(partial),false)
    assert.equal(fs.existsSync(path.dirname(partial)),false)
    assertCompleted(await waitItem('retained',i=>i.status==='completed'),proof.fixtures.retained)
    await capture('090-native-active-cancel-clean.png')
    await pointerClickSel('dialog[open] button[aria-label="Close"]')
    await queue('retry')
    const failed=await waitItem('retry',i=>i.status==='failed')
    assert.match(failed.errorMessage,/HTTP 403/)
    assert.equal(failed.downloadedBytes,0)
    assert(await rowStatus('retry','Failed'))
    await capture('090-native-provider-denied.png')
    fs.writeFileSync(marker('retry-allowed'),'Authorized authored response only\n',{flag:'wx'})
    await pointerClickSel(aria('Retry download '+titles.retry))
    const retried=await waitItem('retry',i=>i.status==='completed')
    assertCompleted(retried,proof.fixtures.retry)
    assert(await rowStatus('retry','Completed'))
    fs.writeFileSync(marker('offline'),'Upstream WAV endpoints withheld\n',{flag:'wx'})
    proof.stages.push({phase,identity,completed:completed.id,cancelled:cancelled.id,retried:retried.id,upstreamMediaGets:log().split('\n').filter(line=>/ GET \/download-090-(resume|cancel|retained|retry)\.wav /.test(line)).length})
    fs.writeFileSync(stageFile,JSON.stringify(proof,null,2))
    ok('separate native restart validates original range; active cancel removes partial; provider denial and explicit retry recover',true)
  }

  if(phase==='download-090-offline'){
    const proof=readProof(), prior=proof.stages[1]
    assert.equal(proof.stages.length,2)
    assert.equal(prior.phase,'download-090-resume')
    assert.ok(fs.existsSync(marker('offline')))
    // Explicit endpoint refusal is a harness probe, not the app decoder. Count
    // subsequent upstream requests only after this controlled witness.
    const unavailable=await fetch(S+'/'+filename('resume'),{redirect:'error'})
    assert.equal(unavailable.status,503)
    const mediaGets=()=>log().split('\n').filter(line=>/ GET \/download-090-(resume|cancel|retained|retry)\.wav /.test(line)).length
    const before=mediaGets()
    await openDownloads()
    const completed=await waitItem('resume',i=>i.status==='completed')
    assert.equal(completed.id,prior.completed)
    const file=ownedFile(completed)
    assertCompleted(completed,proof.fixtures.resume)
    const playSelector=await js(`const row=[...document.querySelectorAll('.download-row')].find(r=>r.querySelector('.download-title')?.textContent.trim()===arguments[0]);const btn=row?.querySelector('button[title="Play offline stream"]');return btn?'button[aria-describedby='+JSON.stringify(btn.getAttribute('aria-describedby'))+'][title="Play offline stream"]':null`,titles.resume)
    assert.ok(playSelector)
    await js(`window.__090Events=[];for(const type of ['playing','seeked'])document.addEventListener(type,e=>{if(e.isTrusted&&e.target instanceof HTMLAudioElement)window.__090Events.push({type,src:e.target.currentSrc,time:e.target.currentTime})},true)`)
    await pointerClickSel(playSelector)
    const decoder=await until(`(()=>{const a=document.querySelector('.audio-player-bar audio');return a&&!a.paused&&a.readyState>=2&&a.currentTime>.3&&Math.abs(a.duration-65)<1&&a.seekable.length>0&&window.__090Events.some(e=>e.type==='playing'&&e.src===a.currentSrc)?{src:a.currentSrc,time:a.currentTime}:null})()`,25000)
    assert.ok(decoder,'Actual offline saved WAV did not decode')
    assert.ok(decoder.src.startsWith('blob:'),'Expected Linux native saved-WAV owned Blob decoder')
    // Saved download track is a generic stream, not a podcast; use its
    // actual Seek range (trusted WebDriver click at the center).
    assert(await until("document.querySelector('input[aria-label=\"Seek audio position\"]')"))
    await pointerClickSel('input[aria-label="Seek audio position"]')
    const seek=await until(`(()=>{const a=document.querySelector('.audio-player-bar audio');return a?.currentSrc===${JSON.stringify(decoder.src)}&&a.currentTime>29&&window.__090Events.some(e=>e.type==='seeked'&&e.src===a.currentSrc&&e.time>29)?a.currentTime:null})()`,10000)
    assert.ok(seek)
    await capture('090-native-offline-decoder-seek.png')
    assert.equal(mediaGets(),before,'Saved playback must not contact withheld upstream')
    await pointerClickSel(aria('Stop playback'))
    assert(await until("!document.querySelector('.audio-player-bar audio')||document.querySelector('.audio-player-bar audio').paused"))
    await openDownloads()
    await pointerClickSel(aria('Delete download '+titles.resume))
    await pointerClickText('button','Keep download')
    assertCompleted(await waitItem('resume',i=>i.status==='completed'),proof.fixtures.resume)
    await pointerClickSel(aria('Delete download '+titles.resume))
    await pointerClickText('button','Delete saved file')
    const deadline=Date.now()+10000
    while(Date.now()<deadline&&(await actualDownloads()).some(i=>i.id===completed.id))await wait(100)
    assert.ok(!(await actualDownloads()).some(i=>i.id===completed.id))
    assert.equal(fs.existsSync(file),false)
    assertCompleted(await waitItem('retained',i=>i.status==='completed'),proof.fixtures.retained)
    assertCompleted(await waitItem('retry',i=>i.status==='completed'),proof.fixtures.retry)
    assert.equal(mediaGets(),before)
    await capture('090-native-offline-keep-delete.png')
    proof.stages.push({phase,identity,decoder:{srcKind:decoder.src.split(':')[0],time:decoder.time,seek},noUpstreamRequests:true,deleted:completed.id})
    fs.writeFileSync(stageFile,JSON.stringify(proof,null,2))
    ok('third process with authored upstream withheld: actual offline decode and seek, Keep then physical Delete, sibling retention',true)
  }
  note('090 scope','Actual Linux WebKitGTK dev/native download authority, authored local sources only; no provider entitlement, packaged or physical device claim')
}
