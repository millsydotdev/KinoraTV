import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.equal(new URL(origin).hostname,'127.0.0.1')
const require=createRequire(process.env.PW_REQUIRE)
const packed=require('@sparticuz/chromium');const bin=packed.default??packed
const browser=await require('playwright-core').chromium.launch({executablePath:await bin.executablePath(),args:bin.args,headless:true})
const wav=await readFile(process.env.KINORA_AUTHORED_WAV)
assert.ok(wav.length>50000)
try{
for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
 const context=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block'})
 let release,requests=0
 const waiting=new Promise(r=>{release=r})
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url())
  if(url.origin!==origin)return route.abort()
  if(url.pathname!='/__qa_owned_tone.wav')return route.continue()
  requests+=1
  await waiting
  return route.fulfill({body:wav,contentType:'audio/wav'})
 })
 try{
 const page=await context.newPage()
 await page.addInitScript(()=>{
  if(localStorage.getItem('kinora.onboarding.v2'))return
  localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:['radio'],completedSteps:['channels'],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
  localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false}))
 })
 await page.goto(origin+'/radio')
 const trigger=page.getByRole('button',{name:'Tune Custom Radio URL',exact:true})
 await (touch?trigger.tap():trigger.click())
 const form=page.getByRole('form',{name:'Tune a custom station'})
 const source=form.getByLabel('Radio stream URL')
 const submit=form.getByRole('button',{name:'Play Stream',exact:true})
 const selected=page.getByRole('region',{name:'Selected radio station'})
 const name='Owned local tone'
 await form.getByRole('textbox',{name:/Station name/}).fill(name)
 await source.fill('ftp://127.0.0.1/__qa_owned_tone.wav')
 await submit.focus();await page.keyboard.press('Enter')
 await page.getByText('Enter a valid http:// or https:// radio stream address.',{exact:true}).waitFor()
 assert.equal(await source.evaluate(el=>el===document.activeElement),true)
 assert.equal(await source.getAttribute('aria-invalid'),'true')
 assert.match(await source.evaluate(el=>document.getElementById(el.getAttribute('aria-describedby'))?.textContent),/valid http/)
 assert.equal(await selected.count(),0)
 assert.equal(requests,0)
 await source.fill(origin+'/__qa_owned_tone.wav')
 assert.equal(await source.getAttribute('aria-invalid'),null)
 await submit.focus();await page.keyboard.press('Enter')
 const now=selected.getByRole('button',{name:'Open Now Playing',exact:true})
 await now.waitFor()
 assert.equal(await now.evaluate(n=>n===document.activeElement),true)
 const description=await now.evaluate(n=>document.getElementById(n.getAttribute('aria-describedby'))?.textContent)
 assert.match(description,/Tuning into.*Owned local tone/)
 release()
 const audio=page.locator('.audio-player-bar audio')
 await audio.waitFor({state:'attached'})
 await page.waitForFunction(()=>{const a=document.querySelector('.audio-player-bar audio');return a&&a.currentTime>.15&&a.webkitAudioDecodedByteCount>0&&!a.paused})
 assert.ok(requests>0)
 await selected.getByRole('status').getByText('Now playing',{exact:false}).waitFor()
 assert.equal(await now.evaluate(n=>n===document.activeElement),true)
 console.log(JSON.stringify({width,invalidKeepsFormFocus:true,acceptedExactNowPlayingFocus:true,heldBeforeDecoder:true,actualAuthoredAudioThenDecoded:true}))
 }finally{release();await context.close()}
}
}finally{await browser.close()}
