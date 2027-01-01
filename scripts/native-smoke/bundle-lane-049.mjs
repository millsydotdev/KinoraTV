#!/usr/bin/env node
// #049/B03: actual Linux package identity and isolated native runtime comparison.
// No package installation, release, manual valid manifest request or update install.
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {execFileSync,spawn,spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {physicalPackageBinary,readLauncherIdentity} from './bundle-lane-049-identity.mjs'
import {assertUpdaterLaneObservation} from './bundle-lane-049-updater-observation.mjs'

const deadline=performance.now()+330_000
const remaining=()=>{const ms=Math.floor(deadline-performance.now());assert.ok(ms>0,'overall native operator deadline expired');return ms}
const [prodDeb,stageDeb]=process.argv.slice(2)
assert.ok(prodDeb&&stageDeb&&process.argv.length===4,'usage: node scripts/native-smoke/bundle-lane-049.mjs PROD.deb STAGING.deb')
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim()
const head=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}')
assert.equal(head,process.env.KINORA_049_EXPECTED_SHA)
assert.equal(git('status','--porcelain','--untracked-files=no'),'')
assert.equal(process.platform,'linux')
assert.ok(process.env.DISPLAY&&process.env.XAUTHORITY&&process.env.DBUS_SESSION_BUS_ADDRESS,'fresh Xvfb and dbus-run-session required')
assert.ok(!process.env.WAYLAND_DISPLAY,'dedicated X11 display required')
const expectedUid=Number(process.env.KINORA_049_UID),expectedGid=Number(process.env.KINORA_049_GID)
assert.ok(Number.isSafeInteger(expectedUid)&&expectedUid>0&&Number.isSafeInteger(expectedGid)&&expectedGid>0)
assert.equal(process.getuid(),expectedUid);assert.equal(process.getgid(),expectedGid)
const hostNet=process.env.KINORA_049_HOST_NET_NS,hostPid=process.env.KINORA_049_HOST_PID_NS
assert.match(hostNet??'',/^net:\[\d+\]$/);assert.match(hostPid??'',/^pid:\[\d+\]$/)
const ownNet=fs.readlinkSync('/proc/self/ns/net'),ownPid=fs.readlinkSync('/proc/self/ns/pid')
assert.notEqual(ownNet,hostNet,'a fresh network namespace is required');assert.notEqual(ownPid,hostPid,'a fresh PID namespace is required')
function privilegeReceipt(pid){
 const base='/proc/'+pid,status=fs.readFileSync(base+'/status','utf8')
 const field=name=>status.match(new RegExp('^'+name+':[\\t ]*([^\\r\\n]*)$','m'))?.[1]?.trim()
 const uid=field('Uid')?.split(/\s+/).map(Number),gid=field('Gid')?.split(/\s+/).map(Number)
 assert.deepEqual(uid,[expectedUid,expectedUid,expectedUid,expectedUid]);assert.deepEqual(gid,[expectedGid,expectedGid,expectedGid,expectedGid])
 assert.equal(field('Groups'),'','supplementary groups must be cleared')
 assert.equal(field('NoNewPrivs'),'1','NoNewPrivs required')
 const caps={}
 for(const name of ['CapInh','CapPrm','CapEff','CapBnd','CapAmb']){const value=field(name);assert.match(value??'',/^0+$/);caps[name]=value}
 assert.equal(fs.readlinkSync(base+'/ns/net'),ownNet);assert.equal(fs.readlinkSync(base+'/ns/pid'),ownPid)
 return {uid:expectedUid,gid:expectedGid,groups:[],noNewPrivs:true,caps,networkNamespace:ownNet,pidNamespace:ownPid}
}
const isolation=privilegeReceipt('self')
const bootstrap=fs.realpathSync(process.env.HOME)
assert.equal(bootstrap,process.env.KINORA_049_BOOTSTRAP)
assert.ok(fs.realpathSync(process.env.XAUTHORITY).startsWith(bootstrap+'/'),'Xauthority must be created under the fresh launcher home')
const exec=(file,args,env=process.env)=>execFileSync(file,args,{encoding:'utf8',env,timeout:Math.min(30000,remaining()),killSignal:'SIGKILL'}).trim()
assert.match(exec('tauri-driver',['--version']),/\b2\.2\.0\b/)
exec('sh',['-c','command -v WebKitWebDriver && command -v xdotool && command -v dpkg-deb'])
const net=JSON.parse(exec('ip',['-j','link','show']))
assert.deepEqual(net.map(link=>link.ifname),['lo'],'actual loopback-only namespace required')
assert.ok(net[0].flags.includes('UP'))
assert.equal(exec('ip',['route','show','default']),'')
assert.equal(exec('ip',['-6','route','show','default']),'')
const dir=path.resolve(process.env.KINORA_049_DIR??'')
assert.ok(process.env.KINORA_049_DIR&&path.isAbsolute(process.env.KINORA_049_DIR)&&!fs.existsSync(dir),'new absolute disposable evidence directory required')
const parent=fs.realpathSync(path.dirname(dir))
assert.equal(path.dirname(dir),parent,'evidence parent must not resolve through a symlink')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const shaFile=file=>exec('sha256sum',['--',file]).split(/\s+/)[0]
const expected={production:process.env.KINORA_049_PROD_DEB_SHA,staging:process.env.KINORA_049_STAGE_DEB_SHA}
const packageInputs={production:fs.realpathSync(prodDeb),staging:fs.realpathSync(stageDeb)}
for(const lane of ['production','staging']){
 assert.match(expected[lane]??'',/^[a-f0-9]{64}$/)
 assert.ok(fs.statSync(packageInputs[lane]).isFile())
 assert.equal(shaFile(packageInputs[lane]),expected[lane])
}
assert.notEqual(expected.production,expected.staging)
fs.mkdirSync(dir,{mode:0o700})
const home=path.join(dir,'home'),data=path.join(home,'data'),config=path.join(home,'config'),cache=path.join(home,'cache'),runtime=path.join(home,'runtime'),state=path.join(home,'state')
for(const p of [home,data,config,cache,runtime,state])fs.mkdirSync(p,{mode:0o700})
const env={PATH:process.env.PATH,HOME:home,XDG_DATA_HOME:data,XDG_CONFIG_HOME:config,XDG_CACHE_HOME:cache,XDG_RUNTIME_DIR:runtime,XDG_STATE_HOME:state,
 DISPLAY:process.env.DISPLAY,XAUTHORITY:process.env.XAUTHORITY,DBUS_SESSION_BUS_ADDRESS:process.env.DBUS_SESSION_BUS_ADDRESS,GDK_BACKEND:'x11',LANG:'C.UTF-8',TZ:'UTC'}
const version=JSON.parse(fs.readFileSync('package.json','utf8')).version
const prodId='io.github.millsydotdev.kinora',stageId=prodId+'.staging'
const prodEndpoint='https://github.com/millsydotdev/KinoraTV/releases/latest/download/latest.json'
const stageEndpoint='https://github.com/millsydotdev/KinoraTV/releases/download/staging-latest/latest.json'
const prodData=path.join(data,prodId),stageData=path.join(data,stageId)
const descriptor={
 production:{identifier:prodId,name:'Kinora',title:'Kinora',environment:'Production',packageName:'kinora',binaryName:'kinora',wrongEndpoint:stageEndpoint},
 staging:{identifier:stageId,name:'Kinora Staging',title:'Kinora [Staging]',environment:'Staging',packageName:'kinora-staging',binaryName:'kinora-staging',wrongEndpoint:prodEndpoint}
}
const report={head,tree,version,scope:'Actual unpacked unsigned Linux Debian packages; native WebDriver and X11 window. No installed-system, signature, physical-device or cross-platform claim.',isolation:{...isolation,hostNetworkNamespace:hostNet,hostPidNamespace:hostPid,overallLimitSeconds:330},network:{interfaces:net.map(link=>link.ifname),defaultIPv4:false,defaultIPv6:false},source:{},packages:{},launches:[],headless:[],failure:null}
for(const file of ['package.json','scripts/tauri-command.mjs','vite.config.ts','src/lib/native.ts','src-tauri/build.rs',
 'src-tauri/src/headless.rs','src-tauri/tauri.linux-speech.conf.json','src-tauri/tauri.conf.json','src-tauri/tauri.staging.conf.json','src-tauri/src/main.rs','src-tauri/src/lib.rs','src-tauri/src/updater.rs','src-tauri/src/remote_server.rs','src/screens/settings/SettingsSystemSections.tsx','scripts/native-smoke/bundle-lane-049.mjs','scripts/native-smoke/bundle-lane-049-identity.mjs','scripts/native-smoke/run-bundle-lane-049.sh','scripts/native-smoke/bundle-lane-049.md']){
 const bytes=fs.readFileSync(file);assert.equal(sha(bytes),sha(execFileSync('git',['show',head+':'+file])));report.source[file]=sha(bytes)
}
function fileTree(root){
 if(!fs.existsSync(root))return null
 const entries=[]
 function walk(dir,relative=''){
  for(const name of fs.readdirSync(dir).sort()){
   const full=path.join(dir,name),rel=path.join(relative,name),st=fs.lstatSync(full)
   if(st.isSymbolicLink()){entries.push([rel,'symlink',sha(fs.readlinkSync(full))]);continue}
   if(st.isDirectory()){entries.push([rel,'dir']);walk(full,rel)}
   else {assert.ok(st.isFile());entries.push([rel,'file',st.size,shaFile(full)])}
  }
 }
 walk(root);return {entries:entries.length,sha256:sha(JSON.stringify(entries))}
}
const authoritySnapshot=id=>Object.fromEntries([['data',data],['config',config],['cache',cache],['state',state]].map(([name,base])=>[name,fileTree(path.join(base,id))]))
function findFiles(root,suffix){
 const results=[]
 for(const name of fs.readdirSync(root)){
  const file=path.join(root,name),stat=fs.lstatSync(file)
  if(stat.isDirectory())results.push(...findFiles(file,suffix))
  else if(stat.isFile()&&name.endsWith(suffix))results.push(file)
 }
 return results
}
function extract(lane){
 const input=packageInputs[lane],def=descriptor[lane],root=path.join(dir,'package-'+lane)
 fs.mkdirSync(root,{mode:0o700})
 const fields=Object.fromEntries(['Package','Version','Architecture'].map(field=>[field,exec('dpkg-deb',['--field',input,field])]))
 assert.equal(fields.Package,def.packageName);assert.equal(fields.Version,version)
 assert.equal(fields.Architecture,exec('dpkg',['--print-architecture']))
 exec('dpkg-deb',['--extract',input,root])
 const binary=physicalPackageBinary(root,def.binaryName)
 const desktopFiles=findFiles(path.join(root,'usr/share/applications'),'.desktop')
 assert.equal(desktopFiles.length,1)
 const desktop=fs.readFileSync(desktopFiles[0],'utf8')
 const {launcherName,launcherExec,icon}=readLauncherIdentity(desktop,def)
 const icons=findFiles(path.join(root,'usr/share/icons'),'.png').filter(file=>path.basename(file,'.png')===icon)
 assert.ok(icons.length>0,'declared package launcher icon must exist')
 report.packages[lane]={sha256:expected[lane],fields,executable:path.relative(root,binary),executableSha256:shaFile(binary),launcher:path.relative(root,desktopFiles[0]),launcherSha256:sha(desktop),launcherName,launcherExec,icon,iconSha256:icons.map(file=>shaFile(file))}
 return binary
}
const W='http://127.0.0.1:4444'
async function wd(method,route,body){
 const r=await fetch(W+route,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(Math.min(15000,remaining()))})
 const j=await r.json()
 if(!r.ok||j.value?.error)throw new Error(method+' '+route+': '+(j.value?.message??r.status))
 return j.value
}
async function until(fn,ms=45000){
 const end=performance.now()+Math.min(ms,remaining())
 let prior
 while(performance.now()<end){try{const value=await fn();if(value)return value}catch(e){prior=e}await delay(200)}
 throw new Error('Bounded native readiness expired'+(prior?': '+prior.message:''))
}
async function launch(lane,binary,label,readSentinel,writeSentinel,soundPreference=null){
 const def=descriptor[lane],driverLog=fs.openSync(path.join(dir,label+'-driver.log'),'wx',0o600)
 const driver=spawn('tauri-driver',['--port','4444'],{env,detached:true,stdio:['ignore',driverLog,driverLog]})
 fs.closeSync(driverLog)
 let session,nativePid,driverIsolation,nativeIsolation
 try{
  assert.ok(driver.pid)
  driverIsolation=privilegeReceipt(driver.pid)
  await until(async()=>driver.exitCode===null&&(await wd('GET','/status'))?.ready,15000)
  const s=await wd('POST','/session',{capabilities:{alwaysMatch:{browserName:'wry','tauri:options':{application:binary}}}})
  session='/session/'+s.sessionId
  const js=(script,...args)=>wd('POST',session+'/execute/sync',{script,args})
  const jsAsync=(script,...args)=>wd('POST',session+'/execute/async',{script,args})
  await wd('POST',session+'/timeouts',{script:12000})
  await until(()=>js("return Boolean(window.__TAURI_INTERNALS__?.invoke && document.querySelector('.sidebar,.setup'))"))
  // A cold app can initially be at setup; use the real router, as the existing native smoke does.
  await js("history.pushState({},'', '/settings/about');dispatchEvent(new PopStateEvent('popstate'))")
  await until(()=>js("return Boolean(document.querySelector('#set-updates'))"))
  const autoSelector='[role="switch"][aria-label="Automatic update checks"]'
  const switchPresent=await js('return Boolean(document.querySelector(arguments[0]))',autoSelector)
  let autoBefore=null,autoAfter=null
  if(lane==='production'){
   assert.equal(switchPresent,true,'production updater switch must be present')
   autoBefore=await until(()=>js('return document.querySelector(arguments[0])?.getAttribute("aria-checked")',autoSelector))
   assert.equal(autoBefore,label==='production-reopen'?'false':'true')
   if(autoBefore==='true'){
    const found=await wd('POST',session+'/element',{using:'css selector',value:autoSelector})
    const element=found['element-6066-11e4-a52e-4f735466cecf']??found.ELEMENT
    await wd('POST',session+'/element/'+element+'/click',{})
   }
   autoAfter=await until(()=>js('const value=document.querySelector(arguments[0])?.getAttribute("aria-checked");return value==="false"?value:null',autoSelector))
  }else{
   assert.equal(lane,'staging')
   assert.equal(switchPresent,false,'staging must not render updater controls')
  }
  const info=await jsAsync("const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('app_info').then(done,error=>done({failure:String(error)}))")
  assert.equal(info.name,def.name);assert.equal(info.version,version);assert.equal(info.profile,'release');assert.equal(info.os,'linux')
  assert.equal(info.commitHash,head.slice(0,8))
  assert.equal(path.resolve(info.dataDir),path.join(data,def.identifier))
  assert.equal(fs.realpathSync(info.dataDir),info.dataDir,'actual data directory must remain owned')
  const ui=await until(async()=>{
   const got=await js("return {text:document.body.innerText,channel:document.querySelector('[aria-label=\"Update release channel\"]')?.value??null}")
   return got.text.includes('Build mode: '+def.environment)&&got.text.includes('Commit: '+head.slice(0,7))&&got.text.includes(info.dataDir)?got:null
  })
  assert.ok(ui.text.includes('v'+version+' (release) ['+def.environment+']'))
  assert.ok(ui.text.includes(def.name))
  if(lane==='staging'){assert.equal(ui.channel,null);assert.ok(ui.text.includes('Staging updates are disabled until a signed staging manifest is available.'))}
  else assert.equal(ui.channel,'stable')
  const controlCount=await js('return document.querySelector("#set-updates")?.querySelectorAll("button,[role=button],a,[role=link],select,input,[role=switch],[role=combobox],[role=checkbox]").length ?? -1')
  const windowId=await until(()=>{
   const ids=exec('xdotool',['search','--onlyvisible','--name','^'+def.title.replace(/[\[\]]/g,'\\$&')+'$'],env).split(/\s+/).filter(Boolean)
   for(const id of ids){
    try {const pid=exec('xdotool',['getwindowpid',id],env)
      if(fs.realpathSync('/proc/'+pid+'/exe')===binary){
       assert.equal(exec('xdotool',['getwindowname',id],env),def.title);nativePid=Number(pid);return id
      }
    }catch{}
   }
   return null
  },10000)
  nativeIsolation=privilegeReceipt(nativePid)
  // Exact wrong-lane native IPC must reject before its network request.
  // Do not invoke an admitted correct endpoint or native installer.
  const laneCheck=await jsAsync("const endpoint=arguments[0],done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('check_for_updates',{endpoint,allowPrereleases:true,force:true}).then(value=>done({unexpected:value}),error=>done({code:error?.code,message:error?.message}))",def.wrongEndpoint)
  const installCheck=lane==='staging'
   ?await jsAsync("const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('install_discovered_update',{manifestUrl:null,expectedVersion:'0.0.0',expectedCommit:'',allowPrereleases:false}).then(value=>done({unexpected:value}),error=>done({code:error?.code,message:error?.message}))")
   :null
  assertUpdaterLaneObservation({lane,label,switchPresent,autoBefore,autoAfter,channel:ui.channel,controlCount,uiText:ui.text,laneCheck,installCheck})
  let interfaceSounds=null
  if(soundPreference){
   assert.equal(lane,'staging','staging preference check must use the staging package')
   const selector='button[role="switch"][aria-label="Interface sounds"]'
   await js("history.pushState({},'', '/settings/audio');dispatchEvent(new PopStateEvent('popstate'))")
   let value=await until(()=>js('const e=document.querySelector(arguments[0]);return e?.getAttribute("aria-checked")??null',selector))
   assert.ok(value==='true'||value==='false','staging interface-sound switch must be present')
   if(soundPreference.set!==undefined&&value!==String(soundPreference.set)){
    const found=await wd('POST',session+'/element',{using:'css selector',value:selector})
    const element=found['element-6066-11e4-a52e-4f735466cecf']??found.ELEMENT
    await wd('POST',session+'/element/'+element+'/click',{})
    value=await until(()=>js('const v=document.querySelector(arguments[0])?.getAttribute("aria-checked");return v===arguments[1]?v:null',selector,String(soundPreference.set)))
   }
   assert.equal(value,String(soundPreference.expected),'staging interface-sound preference must persist at the expected value')
   interfaceSounds={ariaChecked:value,set:soundPreference.set===undefined?null:String(soundPreference.set)}
   await js("history.pushState({},'', '/settings/about');dispatchEvent(new PopStateEvent('popstate'))")
   await until(()=>js('return Boolean(document.querySelector("#set-updates"))'))
  }
  const sentinelKey='kinora.049.authored-profile-sentinel'
  const prior=await js('return localStorage.getItem(arguments[0])',sentinelKey)
  assert.equal(prior,readSentinel)
  if(writeSentinel!==null){await js('localStorage.setItem(arguments[0],arguments[1])',sentinelKey,writeSentinel);assert.equal(await js('return localStorage.getItem(arguments[0])',sentinelKey),writeSentinel)}
  const screenshot=Buffer.from(await wd('GET',session+'/screenshot'),'base64')
  assert.ok(screenshot.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
  fs.writeFileSync(path.join(dir,label+'-about.png'),screenshot,{flag:'wx',mode:0o600})
  report.launches.push({label,lane,info:{...info,dataDir:path.relative(dir,info.dataDir)},windowTitle:def.title,actualWindowId:windowId,driverIsolation,nativeIsolation,channel:ui.channel,updaterControlCount:controlCount,autoBefore,autoAfter,laneCheck,installCheck,interfaceSounds,sentinelBefore:prior,sentinelAfter:writeSentinel??prior,screenshotSha256:sha(screenshot)})
 }finally{
  if(session)await wd('DELETE',session).catch(()=>{})
  try{process.kill(-driver.pid,'SIGTERM')}catch{}
  await delay(500)
  try{process.kill(-driver.pid,'SIGKILL')}catch{}
  await delay(500)
  if(nativePid){
   const isOwn=()=>{try{return fs.realpathSync('/proc/'+nativePid+'/exe')===binary}catch{return false}}
   if(isOwn()){
    try{process.kill(nativePid,'SIGKILL')}catch{}
    throw new Error('Native package did not exit cleanly after its own WebDriver session closed')
   }
  }
 }
}
try{
 const probe=await fetch(W+'/status',{signal:AbortSignal.timeout(1000)}).then(()=>true,()=>false)
 assert.equal(probe,false,'a preexisting native driver is not allowed')
 const prod=extract('production'),stage=extract('staging')
 assert.notEqual(report.packages.production.launcher,report.packages.staging.launcher)
 assert.notEqual(report.packages.production.executable,report.packages.staging.executable)
 assert.notEqual(report.packages.production.executableSha256,report.packages.staging.executableSha256)
 const p=randomUUID(),s=randomUUID()
 await launch('production',prod,'production-first',null,p)
 assert.ok(fs.existsSync(prodData));assert.equal(fs.existsSync(stageData),false)
 fs.writeFileSync(path.join(prodData,'049-owned-production-sentinel.txt'),p,{flag:'wx',mode:0o600})
 const prodBefore=authoritySnapshot(prodId)
 const standalone=path.join(data,'kinora')
 assert.equal(fs.existsSync(standalone),false)
 for(const flag of ['--server','--headless','KINORA_MODE=server']){
  const byEnv=flag==='KINORA_MODE=server'
  const args=byEnv?[]:[flag,'--data-dir',prodData]
  const refusalEnv={...env,KINORA_DATA_DIR:prodData}
  if(byEnv)refusalEnv.KINORA_MODE='server'
  const refused=spawnSync(stage,args,{env:refusalEnv,encoding:'utf8',timeout:Math.min(8000,remaining()),killSignal:'SIGKILL'})
  assert.equal(refused.error,undefined);assert.equal(refused.status,2);assert.match(refused.stderr,/Headless server mode is unavailable for this desktop bundle/)
  assert.deepEqual(authoritySnapshot(prodId),prodBefore);assert.equal(fs.existsSync(stageData),false);assert.equal(fs.existsSync(standalone),false)
  report.headless.push({flag,exit:refused.status,productionTree:prodBefore})
 }
 await launch('staging',stage,'staging-first',null,s,{set:false,expected:false})
 assert.ok(fs.existsSync(stageData));assert.deepEqual(authoritySnapshot(prodId),prodBefore)
 fs.writeFileSync(path.join(stageData,'049-owned-staging-sentinel.txt'),s,{flag:'wx',mode:0o600})
 const stageBefore=authoritySnapshot(stageId)
 await launch('production',prod,'production-reopen',p,null)
 assert.deepEqual(authoritySnapshot(stageId),stageBefore)
 await launch('staging',stage,'staging-reopen',s,null,{expected:false})
 assert.equal(fs.readFileSync(path.join(prodData,'049-owned-production-sentinel.txt'),'utf8'),p)
 assert.equal(fs.readFileSync(path.join(stageData,'049-owned-staging-sentinel.txt'),'utf8'),s)
 report.finalIsolation={productionBeforeStage:prodBefore,stagingBeforeProductionReopen:stageBefore,prodSentinelPreserved:true,stageSentinelPreserved:true,standaloneCreated:fs.existsSync(standalone)}
 assert.equal(report.finalIsolation.standaloneCreated,false)
 console.log('PASS #049 actual unpacked production/staging Linux bundle identity and isolated native runtime')
}catch(e){report.failure=String(e);throw e}
finally{fs.writeFileSync(path.join(dir,'receipt.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600})}
