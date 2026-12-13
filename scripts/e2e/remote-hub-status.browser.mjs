#!/usr/bin/env node
// Exact build, actual Settings → Connected Devices Hub. Remote calls are intercepted in an owned test browser.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../../', import.meta.url))
const mods = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const require = existsSync(mods) ? createRequire(path.join(mods, '..', 'package.json')) : createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const packaged = process.env.KINORA_CHROMIUM ? undefined : require('@sparticuz/chromium')
const bin = packaged?.default ?? packaged
const origin = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4173').origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const out = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR ?? path.join(root, '.local/remote-status'))
await mkdir(out, { recursive:true })
const red = process.env.KINORA_099_OBSERVE_OLD_REMOTE_STATUS === '1'
const wSelected = Number(process.env.KINORA_099_WIDTH ?? 0)
const sizes = [[1440,900],[390,844]].filter(([w])=>wSelected===0||wSelected===w)
assert.ok(sizes.length)
const sha = (data) => createHash('sha256').update(data).digest('hex')
const head = execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()
if(process.env.KINORA_E2E_EXPECTED_SHA) assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const captures = {
  head, red, browser:'Chromium with disposable IPC', noRemoteDevice:true,
  indexSha256:sha(await readFile(path.join(root,'dist','index.html'))),
  diffSha256:sha(execFileSync('git',['-C',root,'diff','--binary','HEAD','--','src','index.html','package*.json','vite.config.*'])),
  runs:[], errors:[],
}

function seed() {
  localStorage.setItem('kinora.version.v1','0.6.2')
  localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:'desktop',demoMode:false}))
  localStorage.setItem('kinora.onboarding.v2',JSON.stringify({
    version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],
    pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false,
  }))
  localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
  const status = {
    running:true, port:5198, localIp:'192.0.2.87', serverUrl:'https://owned-pairing-fixture.invalid:5198',
    pairingPin:'2718', tlsFingerprint:'AB'.repeat(32), connectedClients:1, mode:'standalone', trustedDevicesCount:1,
  }
  const waiters=[]
  const traces={statusReads:0,forbidden:[],received:[]}
  window.kinora099 = {
    traces,
    release(index, mode) {
      const reply=waiters[index-1]
      if(!reply)throw new Error('No pending owned fixture receipt at that index')
      waiters[index-1]=null
      traces.received.push({index,mode})
      if(mode==='refused')reply.reject({ code:'storage', message:'Owned test server status unavailable' })
      else reply.resolve(mode==='running'?status:{...status,running:false,connectedClients:0})
    },
  }
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}}
  window.__TAURI_INTERNALS__ = {
    metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},
    transformCallback:()=>0, convertFileSrc:(value)=>value,
    async invoke(command) {
      switch(command) {
        case 'app_info': return {version:'0.6.2',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
        case 'get_platform_mode': return {mode:'standalone'}
        case 'get_remote_server_status':
          traces.statusReads++;
          return new Promise((resolve,reject)=>{waiters.push({resolve,reject})})
        case 'load_sources':return {sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
        case 'get_trusted_devices':return [{id:'owned-paired',name:'Owned Stored Pairing',revoked:false,createdAt:1,lastSeen:1}]
        case 'dvr_get_recordings':
        case 'dvr_get_rules':
        case 'get_audit_log':
        case 'get_local_libraries': return []
        default:
          if (/^(start_remote_server|stop_remote_server|set_platform_mode|discover_kinora_servers|revoke_trusted_device|rename_trusted_device|pair_device|client_server)/.test(command)) {
            traces.forbidden.push(command)
            throw {code:'not_allowed',message:'This exact test authorizes no remote action'}
          }
          return null
      }
    },
  }
}
let browser
try {
  browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(), args:bin?.args,headless:true})
  for(const [w,h] of sizes) {
    const touch=w<600
    const context=await browser.newContext({viewport:{width:w,height:h},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
    const p=await context.newPage()
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.setDefaultTimeout(12500)
    const run={w,h,observed:[]}
    const capture=async(name)=>p.screenshot({path:path.join(out,w+'-'+name+'.png'),animations:'disabled'})
    await context.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
    await context.addInitScript(seed)
    const hit=el=>touch?el.tap():el.press('Enter')
    const dialog=p.getByRole('dialog',{name:'Wireless Remote Control & Connected Devices',exact:true})
    const refresh=dialog.getByRole('button',{name:'Refresh',exact:true})
    const close=dialog.getByRole('button',{name:'Close',exact:true})
    const button=p.getByRole('button',{name:'Connected Devices Hub',exact:true})
    const waitRead=(n)=>p.waitForFunction(count=>window.kinora099.traces.statusReads===count,n)
    const release=(index,mode)=>p.evaluate(({index,mode})=>window.kinora099.release(index,mode),{index,mode})
    const banner=dialog.locator('.remote-status-banner')
    const pair=dialog.locator('.remote-pin-display')
    const read=async (phase) => ({
      phase, status:(await banner.innerText()).replace(/\s+/g,' '),
      pin:await pair.count(), url:await dialog.locator('.remote-url-input').count(),
      toggle:await dialog.getByRole('button',{name:/^(Start|Stop) Server$/}).count(),
    })
    const mustUnknown=(value)=> {
      assert.equal(value.pin,0); assert.equal(value.url,0); assert.equal(value.toggle,0)
      assert.doesNotMatch(value.status,/Server Online|Server Stopped|\d+ clients? connected/)
    }
    try {
      await p.goto(origin+'/settings/data',{waitUntil:'domcontentloaded'})
      const group=p.getByRole('button',{name:'Server, Companion & Sync Architecture',exact:true})
      if(await group.getAttribute('aria-expanded')==='false')await hit(group)
      await hit(button)
      await dialog.waitFor()
      await waitRead(1)
      let before=await read('first-status-held')
      if(red){ assert.match(before.status,/Server Stopped/); assert.equal(before.toggle,1) }
      else{ mustUnknown(before); assert.match(before.status,/Checking remote server status/) }
      run.observed.push(before)
      await capture('first-read-held')
      await release(1,'running')
      await banner.getByText('Server Online',{exact:true}).waitFor()
      await pair.waitFor()
      assert.match((await read('running')).status,/1 client connected/)
      await hit(refresh)
      await waitRead(2)
      const pending=await read('refresh-held')
      if(red){ assert.equal(pending.pin,1); assert.equal(pending.url,1) }
      else{ mustUnknown(pending); assert.match(pending.status,/Checking remote server status/) }
      run.observed.push(pending)
      await release(2,'refused')
      await dialog.getByRole('alert').filter({hasText:'Could not read remote server status.'}).waitFor()
      const denied=await read('refresh-refused')
      if(red){ assert.equal(denied.pin,1); assert.equal(denied.url,1); assert.match(denied.status,/Server Online/) }
      else{ mustUnknown(denied); assert.match(denied.status,/Server status unavailable/) }
      run.observed.push(denied)
      // Vary the exact stale/unknown transition within this disposable pane without pressing Start.
      await capture('refused-refresh')
      await hit(refresh)
      await waitRead(3)
      await release(3,'stopped')
      await banner.getByText('Server Stopped',{exact:true}).waitFor()
      assert.equal(await pair.count(),0)
      assert.equal(await dialog.getByRole('button',{name:'Start Server',exact:true}).isEnabled(),true)
      run.observed.push(await read('stopped-confirmed'))

      await hit(refresh)
      await waitRead(4)
      await hit(close)
      await dialog.waitFor({state:'detached'})
      await hit(button)
      await dialog.waitFor()
      await waitRead(5)
      if(!red)mustUnknown(await read('reopened-awaiting-new-owner'))
      await release(5,'stopped')
      await banner.getByText('Server Stopped',{exact:true}).waitFor()
      await release(4,'running')
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      const latest=await read('old-online-returned-after-reopen')
      if(red){assert.match(latest.status,/Server Online/);assert.equal(latest.pin,1)}
      else{assert.match(latest.status,/Server Stopped/);assert.equal(latest.pin,0);assert.equal(latest.url,0)}
      run.observed.push(latest)
      await capture('new-owner-after-late-read')
      const trace=await p.evaluate(()=>window.kinora099.traces)
      assert.deepEqual(trace.forbidden,[])
      assert.deepEqual(errors,[])
      captures.runs.push({...run,trace})
    } catch(error) {
      captures.errors.push({...run,error:String(error),pageErrors:errors})
      await capture('failure').catch(()=>{})
    } finally {
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await writeFile(path.join(out,'receipt-099-remote-status.json'),JSON.stringify(captures,null,2)+'\n')
}
assert.deepEqual(captures.errors,[],'Actual Remote Hub evidence failed')
console.log('Remote Hub read-only authority: '+captures.runs.length+' real app viewport cases; '+out)
