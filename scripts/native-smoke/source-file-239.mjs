// Scoped #239 actual native user-file source manager / cache witness.
// Three fresh app processes; only authored metadata and no media playback.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const guideName=key=>'Owned XMLTV 239 '+key
const channel='Owned Station 239',channelId='owned.239'
const guideTitle=key=>'Authored programme 239 '+key
const fileName=key=>'owned-239-'+key+'.xml'
const absent=p=>{try{fs.lstatSync(p);return false}catch(e){if(e.code==='ENOENT')return true;throw e}}

export async function runSourceFile239({phase,FX,go,until,js,jsAsync,pointerClickSel,pointerClickText,setValue,sendUserFile,capture,wait,ok,note}){
  const root=fs.realpathSync(process.env.KINORA_SMOKE_DIR)
  assert.equal(fs.realpathSync(FX),path.join(root,'fx'))
  const data=path.join(root,'env-source-file-239','data','io.github.millsydotdev.kinora'),store=path.join(data,'sources')
  assert.equal(fs.realpathSync(data),data)
  const expected=process.env.GITHUB_SHA
  assert.match(expected,/^[a-f0-9]{40}$/)
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),expected)
  const binary=fs.realpathSync('src-tauri/target/debug/kinora')
  const binarySHA=execFileSync('sha256sum',[binary],{encoding:'utf8'}).split(/\s+/)[0]
  assert.equal(binarySHA,process.env.KINORA_239_BINARY_SHA256)
  const app=await jsAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('app_info',{}).then(done).catch(()=>done(null))`)
  assert.equal(app?.commitHash,expected.slice(0,8));assert.equal(app?.dataDir,data);assert.equal(app?.profile,'debug')
  assert.equal(app?.os,'linux')
  // Refuse an ordinary network namespace. The source fixture is entirely local.
  assert.match(execFileSync('ip',['-o','link','show'],{encoding:'utf8'}).trim(),/^\d+: lo:[^\n]+$/)
  assert.equal(execFileSync('ip',['route','show','default'],{encoding:'utf8'}).trim(),'')
  assert.equal(execFileSync('ip',['-6','route','show','default'],{encoding:'utf8'}).trim(),'')
  const processes=[]
  for(const entry of fs.readdirSync('/proc')){
    if(!/^\d+$/.test(entry))continue
    try{
      const proc='/proc/'+entry
      if(fs.readFileSync(proc+'/comm','utf8').trim()!=='kinora'||fs.statSync(proc).uid!==process.getuid()||fs.readlinkSync(proc+'/exe')!==binary)continue
      const stat=fs.readFileSync(proc+'/stat','utf8')
      processes.push({pid:Number(entry),start:stat.slice(stat.lastIndexOf(')')+2).split(/\s+/)[19],ns:fs.readlinkSync(proc+'/ns/net')})
    }catch(error){if(!['ENOENT','ESRCH'].includes(error?.code))throw error}
  }
  assert.equal(processes.length,1)
  assert.equal(processes[0].ns,fs.readlinkSync('/proc/self/ns/net'))
  const identity={...processes[0],expected,binarySHA}
  const ledger=path.join(root,'source-file-239-proof.json')
  let proof=null
  const invoke=async(command,args={})=>{
    const receipt=await jsAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],arguments[1]).then(value=>done({value})).catch(()=>done({refused:true}))`,command,args)
    assert.equal(receipt.refused,undefined,'Actual native receipt unavailable: '+command)
    return receipt.value
  }
  const sources=async()=>{const r=await invoke('read_saved_sources_receipt');assert.ok(r&&!r.notice&&Array.isArray(r.sources)&&Array.isArray(r.guides)&&Array.isArray(r.mappings));return r}
  const cachePath=id=>{assert.match(id,/^gd-[a-z0-9-]+$/);return path.join(store,'guide-'+id+'.json')}
  const ownedCache=id=>{
    const file=cachePath(id)
    assert.equal(fs.realpathSync(file),file);assert.ok(fs.lstatSync(file).isFile())
    return sha(fs.readFileSync(file))
  }
  const caches=()=>absent(store)?[]:fs.readdirSync(store).filter(name=>/^guide-gd-[a-z0-9-]+\.json$/.test(name)).sort()
  const poll=async (check,label,timeout=15000)=>{
    const deadline=Date.now()+timeout
    while(Date.now()<deadline){const result=await check();if(result)return result;await wait(100)}
    throw new Error('Actual source-file witness timed out: '+label)
  }
  const currentProfile=async()=>{const id=await js("return localStorage.getItem('kinora.active_profile.v1')");assert.ok(await js("return JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]').some(p=>p.id===arguments[0])",id));return id}
  const quote=value=>JSON.stringify(value)
  const button=label=>`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${quote(label)})`
  const click=async label=>{assert.ok(await until(`Boolean(${button(label)})`),'Missing actual button: '+label);await pointerClickText('button',label)}
  const manager=async()=>{await go('/sources');assert.ok(await until("location.pathname==='/sources'&&document.querySelector('#sources-panel')&&!document.querySelector('.route-skeleton')"))}
  const input='.page.add-source input[type=file]'
  const openAdd=async kind=>{
    await manager()
    await pointerClickSel('a.sources-add-header[aria-label="Add a source"]')
    assert.ok(await until("location.pathname==='/sources/add'&&document.querySelector('.steps [aria-current=step]')?.textContent.includes('Discover')"))
    if(kind==='guide')await click('XMLTV Guide')
    assert.ok(await until(`document.querySelector(${quote(input)})&&!document.querySelector(${quote(input)}).disabled`))
  }
  const pick=async file=>{
    const canonical=fs.realpathSync(file)
    assert.equal(canonical,file);assert.equal(path.dirname(file),FX);assert.ok(fs.lstatSync(file).isFile())
    const name=path.basename(file),size=fs.statSync(file).size
    await js(`window.__239FileEvent=null;document.addEventListener('change',e=>{if(e.target instanceof HTMLInputElement&&e.target.type==='file'&&e.target.files?.length===1)window.__239FileEvent={trusted:e.isTrusted,name:e.target.files[0].name,size:e.target.files[0].size}}, {capture:true,once:true})`)
    await sendUserFile(input,canonical)
    assert.deepEqual(await until("window.__239FileEvent"),{trusted:true,name,size},'Actual WebDriver-selected authored file')
  }
  const preview=async key=>{
    await openAdd('guide')
    const before=caches(),prior=await sources()
    await pick(path.join(FX,fileName(key)))
    const status=await until("document.querySelector('.validate-status.is-ok')?.textContent")
    assert.equal(status?.trim(),'Guide read: 1 channels, 1 programmes')
    const newFiles=caches().filter(name=>!before.includes(name))
    assert.equal(newFiles.length,1)
    const id=newFiles[0].slice('guide-'.length,-'.json'.length)
    assert.match(id,/^gd-[a-z0-9-]+$/)
    assert.deepEqual(await sources(),prior,'Preview must not add durable source configuration')
    const added=await js("return [...document.querySelectorAll('.ds-toast-stack')].some(e=>e.textContent.includes(arguments[0]))",'Added '+guideName(key))
    assert.equal(added,false,'No optimistic Added receipt for preview')
    const summary=await invoke('load_guide',{id})
    assert.equal(summary?.channels,1);assert.equal(summary?.programmes,1)
    assert.equal(summary.first,proof.window.from);assert.equal(summary.last,proof.window.to)
    assert.deepEqual(await invoke('guide_channels',{id}),[{id:channelId,name:channel}])
    const answer=await invoke('guide_programmes',{queries:[{guide:id,ids:[channelId]}],from:proof.window.from,to:proof.window.to})
    assert.equal(answer.length,1);assert.equal(answer[0].guide,id);assert.equal(answer[0].loaded,true)
    assert.deepEqual(answer[0].matches,[{id:channelId,channel:channelId}]);assert.equal(answer[0].programmes.length,1)
    assert.equal(answer[0].programmes[0].title,guideTitle(key))
    assert.equal(answer[0].programmes[0].start,proof.window.from);assert.equal(answer[0].programmes[0].stop,proof.window.to)
    await setValue('.add-form input.input',guideName(key))
    await capture('239-'+key+'-actual-preview.png')
    return {id,summary,cacheSHA:ownedCache(id)}
  }
  const add=async key=>{
    const draft=await preview(key)
    await click('Continue')
    assert.ok(await until("document.querySelector('.steps [aria-current=step]')?.textContent.includes('Add')"))
    assert.ok(!(await sources()).guides.some(row=>row.id===draft.id))
    await pointerClickSel('.add-actions button.btn-primary')
    assert.ok(await until("location.pathname==='/sources'&&document.querySelector('#sources-panel')"))
    assert.ok(await until(`[...document.querySelectorAll('.ds-toast-stack')].some(e=>e.textContent.includes(${quote('Added '+guideName(key)+': 1 programmes.')}))`),'Checked Add toast missing')
    const receipt=await sources(),rows=receipt.guides.filter(row=>row.id===draft.id)
    assert.equal(rows.length,1);assert.equal(rows[0].origin,'file');assert.equal(rows[0].name,guideName(key));assert.equal(rows[0].url,null)
    assert.equal(rows[0].label,fileName(key));assert.ok(rows[0].lastSuccess>0);assert.deepEqual(rows[0].playlists,[proof.playlist.id])
    assert.equal(ownedCache(draft.id),draft.cacheSHA)
    assert.deepEqual(await invoke('load_guide',{id:draft.id}),draft.summary)
    await capture('239-'+key+'-checked-add.png')
    return {...draft,row:rows[0]}
  }
  const assertGuide=async entry=>{
    assert.equal(ownedCache(entry.id),entry.cacheSHA)
    assert.deepEqual(await invoke('load_guide',{id:entry.id}),entry.summary)
    const current=(await sources()).guides.find(row=>row.id===entry.id)
    assert.deepEqual(current,entry.row)
  }
  const assertGone=async id=>{assert.ok(absent(cachePath(id)));assert.equal(await invoke('load_guide',{id}),null);const answer=await invoke('guide_programmes',{queries:[{guide:id,ids:[channelId]}],from:proof.window.from,to:proof.window.to});assert.equal(answer.length,1);assert.equal(answer[0].loaded,false);assert.deepEqual(answer[0].programmes,[])}
  try{
    if(phase==='source-file-239-add'){
      assert.ok(absent(ledger))
      const from=Math.floor(Date.now()/60000)*60000-600000,to=from+3600000
      const xmlTime=t=>new Date(t).toISOString().replace(/[-:T]/g,'').slice(0,14)+' +0000'
      proof={identity:[identity],window:{from,to},fixtures:{},profile:null,playlist:null,guides:{}}
      for(const key of ['discard','A','B']){
        const xml='<tv><channel id="'+channelId+'"><display-name>'+channel+'</display-name></channel><programme channel="'+channelId+'" start="'+xmlTime(from)+'" stop="'+xmlTime(to)+'"><title>'+guideTitle(key)+'</title><desc>Author-created test metadata.</desc></programme></tv>'
        const file=path.join(FX,fileName(key));fs.writeFileSync(file,xml,{flag:'wx',mode:0o600});proof.fixtures[key]=sha(xml)
      }
      const m3u=path.join(FX,'owned-239.m3u')
      fs.writeFileSync(m3u,'#EXTM3U\n#EXTINF:-1 tvg-id="'+channelId+'",'+channel+'\nhttp://127.0.0.1:18765/239-no-playback.wav\n',{flag:'wx',mode:0o600})
      await go('/setup');await click('Set up later');assert.ok(await until("location.pathname==='/'"));proof.profile=await currentProfile()
      await openAdd('playlist');await pick(m3u);assert.match(await until("document.querySelector('.validate-status.is-ok')?.textContent"),/Playlist read: 1 channel/)
      await setValue('.add-form input.input','Owned playlist 239');await click('Continue');await pointerClickSel('.add-actions button.btn-primary')
      assert.ok(await until("location.pathname==='/sources'"))
      const rows=(await sources()).sources;assert.equal(rows.length,1);assert.equal(rows[0].origin,'file');assert.equal(rows[0].name,'Owned playlist 239');assert.equal(rows[0].channels[0].tvgId,channelId)
      proof.playlist=rows[0]
      const discarded=await preview('discard')
      await click('Back to Sources');await click('Discard and leave');assert.ok(await until("location.pathname==='/sources'"))
      await poll(async()=>absent(cachePath(discarded.id))&&!(await sources()).guides.some(row=>row.id===discarded.id),'discard retires its preview cache')
      await assertGone(discarded.id)
      proof.discarded=discarded.id
      proof.guides.A=await add('A');assert.notEqual(proof.guides.A.id,discarded.id)
      await go('/live')
      assert.ok(await until(`[...document.querySelectorAll('.guide-row')].find(r=>r.textContent.includes(${quote(channel)}))?.textContent.includes(${quote(guideTitle('A'))})`))
      await capture('239-owned-A-guide-rendered.png')
      proof.guides.B=await add('B');assert.notEqual(proof.guides.A.id,proof.guides.B.id)
      await assertGuide(proof.guides.A);await assertGuide(proof.guides.B)
      fs.writeFileSync(ledger,JSON.stringify(proof,null,2)+'\n',{flag:'wx',mode:0o600})
      ok('real native file preview, discarded owner retired, checked Add and exact independent guide caches',true)
    }else{
      assert.equal(fs.realpathSync(ledger),ledger);proof=JSON.parse(fs.readFileSync(ledger,'utf8'))
      assert.equal(await currentProfile(),proof.profile)
      assert.equal(proof.identity.length,phase==='source-file-239-remove'?1:2)
      for(const prior of proof.identity){assert.equal(prior.expected,identity.expected);assert.equal(prior.binarySHA,identity.binarySHA);assert.notEqual(prior.pid,identity.pid);assert.ok(absent('/proc/'+prior.pid),'Earlier native app process must be retired')}
      await manager();assert.deepEqual((await sources()).sources,[proof.playlist])
      if(phase==='source-file-239-remove'){
        await assertGuide(proof.guides.A);await assertGuide(proof.guides.B);await assertGone(proof.discarded)
        const selector='.source-row button.source-main'
        const row=await until(`[...document.querySelectorAll(${quote(selector)})].find(e=>e.getAttribute('aria-label')?.startsWith(${quote(guideName('A')+', programme guide,')}))?.getAttribute('aria-label')`)
        assert.ok(row)
        await pointerClickSel('button.source-main[aria-label='+quote(row)+']')
        assert.ok(await until(`document.querySelector('dialog[open] h2')?.textContent===${quote(guideName('A'))}`))
        await pointerClickText('button','Remove')
        assert.ok(await until("document.querySelector('dialog[open] h2')?.textContent==='Remove this source?'"))
        await pointerClickText('button','Remove source')
        assert.ok(await until(`[...document.querySelectorAll('.ds-toast-stack')].some(e=>e.textContent.includes(${quote('Removed '+guideName('A')+' from Sources')}))`))
        await poll(async()=>absent(cachePath(proof.guides.A.id))&&!(await sources()).guides.some(row=>row.id===proof.guides.A.id),'actual checked removal and cache retirement')
        await assertGone(proof.guides.A.id);await assertGuide(proof.guides.B)
        assert.deepEqual((await sources()).sources,[proof.playlist])
        await capture('239-removed-A-retained-B.png')
        proof.identity.push(identity);fs.writeFileSync(ledger,JSON.stringify(proof,null,2)+'\n')
        ok('fresh native process exact saved caches, actual Remove A and preserved sibling B',true)
      }else{
        await assertGone(proof.discarded);await assertGone(proof.guides.A.id);await assertGuide(proof.guides.B)
        assert.deepEqual((await sources()).guides,[proof.guides.B.row])
        await go('/live')
        assert.ok(await until(`[...document.querySelectorAll('.guide-row')].find(r=>r.textContent.includes(${quote(channel)}))?.textContent.includes(${quote(guideTitle('B'))})`))
        await capture('239-cold-B-guide-rendered.png')
        proof.identity.push(identity);fs.writeFileSync(ledger,JSON.stringify(proof,null,2)+'\n')
        ok('third native process: removed guide never returns and retained guide genuinely renders',true)
      }
    }
  }catch(error){note('239 scoped failure',JSON.stringify({phase,identity,guideCaches:caches(),path:await js("return location.pathname").catch(()=>null),error:String(error)}));await capture('239-'+phase+'-failure.png').catch(()=>{});throw error}
  note('239 scope','Actual WebDriver file-input selection of authored local metadata, native Rust cache and saved source readback; not physical file chooser, provider network, all manager obligations or whole original signoff.')
}
