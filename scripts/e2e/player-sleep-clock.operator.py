"""Generate the authored native-shaped browser replay for the Player timer."""
import hashlib, subprocess, sys

repo, revision = sys.argv[1:]
path = 'scripts/e2e/guide-catch-up.browser.mjs'
raw = subprocess.check_output(['git','-C',repo,'show',f'{revision}:{path}'])
assert hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest() == '614bca016609cd68243d8b44e03e35aac5424d3a', 'Review the current exact tracked browser fixture before regenerating'
s = raw.decode()

def replace(old, new):
 global s
 assert s.count(old)==1, old[:100]
 s=s.replace(old,new,1)

replace("const onlyScene = process.env.KINORA_GUIDE_E2E_SCENE ?? 'all'",
"""const onlyScene = 'settings-continuity'
const expectOldStall = process.env.KINORA_091_EXPECT_STALL === '1'
const resumeProbe = process.env.KINORA_091_RESUME === '1'
const baselineResume = process.env.KINORA_091_RESUME_BASELINE === '1'
assert.ok(!baselineResume || resumeProbe)
assert.ok(!resumeProbe || !expectOldStall)""")
replace("...(onlyScene === sportsCatalogueScene ? [[1024,768],[1920,1080]]","...(resumeProbe ? [[1920,1080]] : onlyScene === sportsCatalogueScene ? [[1024,768],[1920,1080]]")
replace("""                  {...known,start:boot-15*60000,stop:boot+15*60000,title:'Owned C20 Now '+n},
                  {...known,start:boot+15*60000,stop:boot+45*60000,title:'Owned C20 Next '+n},""",
"""                  {...known,start:boot-15*60000,stop:boot+(resumeProbe?60000:30000),title:'Owned timer programme '+n},
                  {...known,start:boot+(resumeProbe?60000:30000),stop:boot+45*60000,title:'Owned following programme '+n},""")
replace('function seedGuide({ version, videoRoute, tuneBRoute, scene, fixtureClock, longGuideGroup, fixtureView, spacingAudit, miniRetry, channelWideLogo, reminderCue, guideRoleOpacity, nonseekHandle, logo157 })', 'function seedGuide({ version, videoRoute, tuneBRoute, scene, fixtureClock, longGuideGroup, fixtureView, spacingAudit, miniRetry, channelWideLogo, reminderCue, guideRoleOpacity, nonseekHandle, logo157, resumeProbe })')
replace("        const fixtureClock = Date.parse(scene === miniMidnightScene ? '2026-12-12T23:45:00Z' : timeCases[scene]?.clock ?? '2026-12-12T12:00:00Z')", "        const fixtureClock = Date.now()")
replace('        }else await page.clock.setFixedTime(new Date(fixtureClock))', "        }")
replace("        await context.addInitScript(seedGuide, { version, videoRoute, tuneBRoute, scene, fixtureClock, longGuideGroup, fixtureView: width === 1920 ? 'tv' : 'desktop', spacingAudit, miniRetry, channelWideLogo, reminderCue, guideRoleOpacity, nonseekHandle, logo157 })",
"""        await context.addInitScript(seedGuide, { version, videoRoute, tuneBRoute, scene, fixtureClock, longGuideGroup, fixtureView: width === 1920 ? 'tv' : 'desktop', spacingAudit, miniRetry, channelWideLogo, reminderCue, guideRoleOpacity, nonseekHandle, logo157, resumeProbe })
        await context.addInitScript(() => {
          // Authored test instrumentation only: record the actual browser
          // lifecycle event and optionally hold timer callbacks, not media or
          // performance.now. No event dispatch or product state mutation.
          const lifecycle=[]
          const lifecycleEvent = e => lifecycle.push({type:e.type, at:performance.now(), trusted:e.isTrusted,
            visibility:document.visibilityState, focused:document.hasFocus()})
          document.addEventListener('visibilitychange',lifecycleEvent)
          window.addEventListener('focus',lifecycleEvent)
          window.addEventListener('pageshow',lifecycleEvent)
          const nativeInterval = window.setInterval.bind(window)
          let hold = false, skipped = 0, registered = 0
          window.setInterval = (callback, delay, ...args) => {
            if (typeof callback !== 'function' || Number(delay)!==250) return nativeInterval(callback,delay,...args)
            if(hold)registered++
            return nativeInterval((...actual) => {
              if(hold) { skipped++; return }
              callback(...actual)
            }, delay, ...args)
          }
          window.owned091Lifecycle = {
            begin:()=>{hold=true;skipped=0;registered=0;lifecycle.length=0},
            end:()=>{hold=false},
            read:()=>({hold,skipped,registered,events:[...lifecycle]}),
          }
          const nodes = new WeakMap()
          const nativeSource = window.AudioContext.prototype.createMediaElementSource
          const nativeCompressor = window.BaseAudioContext.prototype.createDynamicsCompressor
          const nativeGain = window.BaseAudioContext.prototype.createGain
          const state = context => {
            if (!nodes.has(context)) nodes.set(context, { inputs:[], compressors:[], gains:[] })
            return nodes.get(context)
          }
          const derived = new WeakMap()
          window.AudioContext.prototype.createMediaElementSource = function(element) {
            const node = nativeSource.call(this,element)
            const graph = state(this)
            graph.inputs.push(node)
            derived.set(element,graph)
            return node
          }
          window.BaseAudioContext.prototype.createDynamicsCompressor = function() {
            const node = nativeCompressor.call(this)
            state(this).compressors.push(node)
            return node
          }
          window.BaseAudioContext.prototype.createGain = function() {
            const node = nativeGain.call(this)
            state(this).gains.push(node)
            return node
          }
          window.owned091Graph = element => {
            const graph = derived.get(element)
            const compressor = graph?.compressors[0], gain = graph?.gains[0]
            return {inputs:graph?.inputs.length??0,compressors:graph?.compressors.length??0,
              threshold:compressor?.threshold.value??null,ratio:compressor?.ratio.value??null,
              state:compressor?.context.state??null,gain:gain?.gain.value??null}
          }
        })""")
replace("""    target, requests, admissions, residencyCore:""", """    target, requests, admissions, timerProgrammeStop: boot+(resumeProbe?60000:30000), residencyCore:""")
# Reuse the full real Guide tune/expand/media provenance preamble, replacing only later Settings interactions.
needle = """ const broadcast = page.getByTestId('broadcast-hub')
 const full = broadcast.getByRole('button',{name:'Full Guide',exact:true})"""
before, mid, tail = s.partition(needle)
assert mid and tail.count('async function checkTrackAttempt')==1
end_idx=tail.index('async function checkTrackAttempt')
s=before+""" const optionButton=page.getByRole('button',{name:'Playback options',exact:true})
 const openOptions=async()=>{ await hit(optionButton); await page.locator('.menu-item').first().waitFor() }
 const graph=()=>video.evaluate(v=>window.owned091Graph(v))
 const scope=page.locator('.menu-item')
 const waitRatio=ratio=>page.waitForFunction(({v,r})=>{
   const x=window.owned091Graph(v)
   return x.inputs===1 && x.compressors===1 && x.state==='running' && x.threshold===-24 && x.ratio===r
 },{v:video,r:ratio},{timeout:5000})
 // Actual browser DSP, not button text or storage. Real audio comes from owned C20/C19 A.
 await openOptions()
 await hit(scope.filter({hasText:/^Night Mode \\(Off\\)$/}))
 await waitRatio(12)
 const quiet=await graph()
 await capture('night-dsp-on')
 await openOptions()
 await hit(scope.filter({hasText:/^Night Mode \\(Active\\)$/}))
 await waitRatio(1)
 const restored=await graph()
 await measure('same decoder after actual night mode On and Off','fullscreen')

 // Readability is exercised on the same connected video, not merely the
 // illustrative preview. Load a lawful authored WebVTT cue using the actual
 // controls file picker, vary native cue size, restore/remove, keep decoding.
 let readability=null
 if(resumeProbe){
   const controls=page.getByTestId('player-control-hub-btn')
   await hit(controls)
   await hit(page.getByTestId('pch-cat-subtitles'))
   const load=page.getByRole('button',{name:'Load .srt / .vtt File',exact:true})
   const [chooser]=await Promise.all([page.waitForEvent('filechooser'),hit(load)])
   await chooser.setFiles({name:'owned-readability.vtt',mimeType:'text/vtt',buffer:Buffer.from(
     'WEBVTT\\n\\n00:00:00.000 --> 00:01:25.000\\nOwned night readability cue.\\n')})
   const cue=await page.waitForFunction(v=>[...v.textTracks].find(t=>t.mode==='showing' &&
     [...(t.activeCues??[])].some(c=>c.text==='Owned night readability cue.')) && v.isConnected && !v.paused,video,{timeout:5000})
   assert.ok(cue)
   const slider=page.getByRole('slider',{name:/^Font Size/})
   await slider.waitFor()
   const oldFont=Number(await slider.inputValue())
   assert.ok(Number.isFinite(oldFont)&&oldFont>=75&&oldFont<=175)
   await slider.focus()
   await slider.press('End')
   await page.waitForFunction(v=>v.style.getPropertyValue('--cue-font-size')==='175%',video,{timeout:5000})
   const enlarged=await video.evaluate(v=>({size:v.style.getPropertyValue('--cue-font-size'),
     visible:[...v.textTracks].some(t=>t.mode==='showing'&&[...(t.activeCues??[])].some(c=>c.text==='Owned night readability cue.'))}))
   assert.deepEqual(enlarged,{size:'175%',visible:true})
   await capture('owned-cue-enlarged-readability')
   await slider.press('Home')
   for(let n=75;n<oldFont;n+=5)await slider.press('ArrowRight')
   await page.waitForFunction(({v,size})=>v.style.getPropertyValue('--cue-font-size')===size,{v:video,size:oldFont+'%'},{timeout:5000})
   await hit(page.getByRole('button',{name:'Remove loaded file',exact:true}))
   await page.waitForFunction(v=>![...v.textTracks].some(t=>t.mode==='showing'&&[...(t.activeCues??[])].some(c=>c.text==='Owned night readability cue.')),video)
   await hit(page.getByRole('button',{name:'Close Playback Control Hub',exact:true}))
   await measure('same decoder after actual cue enlargement and removal','fullscreen')
   readability={oldFont,enlarged,restored:true,removed:true}
 }
 // Quick cancel of the ordinary preset must not pause or leave a running countdown.
 const hud=page.getByTestId('player-sleep-timer-badge')
 await openOptions()
 await hit(scope.filter({hasText:/^15 minutes$/}))
 await hud.waitFor()
 await hit(hud)
 await hud.waitFor({state:'hidden'})

 // Use the legacy Playback options entry, not the independently queued Control Hub duration fix.
 await openOptions()
 const arm=scope.filter({hasText:/^End of show \\(Owned timer programme 000\\)$/i})
 await arm.waitFor()
 const schedule=await page.evaluate(()=>({target:window.guideFixture.timerProgrammeStop,at:Date.now()}))
 const initial=await video.evaluate(v=>({time:v.currentTime,duration:v.duration,paused:v.paused}))
 assert.ok(schedule.target-schedule.at>=(resumeProbe?16000:15500) && schedule.target-schedule.at<=(resumeProbe?60000:30000),
   'Fixture admission was too late for the actual programme deadline; retry with the authored show timing adjusted, not a product RED')
 assert.ok(Number.isFinite(initial.duration)&&initial.duration-initial.time>(schedule.target-schedule.at)/1000+5,
   'Authored decoder could end naturally first; provide exact longer owned C20 clip')
 await video.evaluate(v=>{
   window.owned091Ticks=[]
   v.addEventListener('timeupdate',()=>window.owned091Ticks.push(performance.now()))
 })
 if(resumeProbe)await page.evaluate(()=>window.owned091Lifecycle.begin())
 await hit(arm)
 await hud.waitFor()
 await capture('real-end-of-show-timer-armed')
 let resumeReceipt=null
 if(resumeProbe){
   const cover=await page.context().newPage()
   await cover.bringToFront()
   try {
     // Require an actual foreground/background transition. Chromium builds
     // that cannot exercise one fail the environment gate, not product RED.
     await page.waitForFunction(()=>document.visibilityState==='hidden'||!document.hasFocus(),undefined,{polling:100,timeout:5000})
     await page.waitForFunction(target=>Date.now()>=target+250, schedule.target,{polling:100,timeout:65000})
     const held=await video.evaluate(v=>({paused:v.paused,ended:v.ended,time:v.currentTime,clock:Date.now(),mono:performance.now(),life:window.owned091Lifecycle.read()}))
     assert.equal(held.paused,false,'deadline callback must still be held before return')
     assert.equal(held.ended,false,'natural EOF is not timer behavior')
     assert.ok(held.time>initialMedia.time+10&&held.life.hold&&held.life.registered>=1&&held.life.skipped>10,'real media advanced with independently held callbacks')
     assert.equal(await hud.count(),1)
     await page.bringToFront()
     await page.waitForFunction(({mono,count})=>window.owned091Lifecycle.read().events.slice(count).some(e=>e.trusted && e.at>=mono &&
       (e.type==='focus'&&e.focused||e.type==='visibilitychange'&&e.visibility==='visible')),{mono:held.mono,count:held.life.events.length},{timeout:5000})
     if(baselineResume){
       await page.waitForTimeout(800)
       assert.equal(await video.evaluate(v=>v.paused),false)
       assert.equal(await hud.count(),1)
     }else{
       await page.waitForFunction(v=>v.paused,video,{timeout:5000})
       await hud.waitFor({state:'hidden'})
     }
     resumeReceipt={held,returned:await page.evaluate(()=>window.owned091Lifecycle.read()),baselineResume}
     assert.ok(resumeReceipt.returned.hold,'do not release the interval to make the check pass')
   } finally { await cover.close() }
 }else{
   await page.waitForFunction(({v,target,old})=>{
     return Date.now()>=target+(old?2500:-1800) && (old||v.paused)
   },{v:video,target:schedule.target,old:expectOldStall},{timeout:35000})
 }
 const terminal=await video.evaluate(v=>({
   at:Date.now(),time:v.currentTime,duration:v.duration,paused:v.paused,ended:v.ended,name:v.currentSrc,
   tickCount:window.owned091Ticks.length,trace:window.c20ObservedMediaEvents,
 }))
 await exactAdmission()
 assert.equal(terminal.name,previous.attachedSource)
 assert.equal(terminal.ended,false,'natural end is not timer verification')
 assert.ok(terminal.tickCount>=12,'require a real actively advancing decoder, not a paused/demo fixture')
 const actualPauses=terminal.trace.filter(x=>x.name==='pause')
 if(expectOldStall||baselineResume){
   assert.equal(terminal.paused,false,'expected the exact old clock starvation, not a setup exception')
   assert.equal(await hud.count(),1)
   assert.equal(actualPauses.length,0)
 }else{
   assert.equal(terminal.paused,true)
   assert.equal(actualPauses.length,1)
   assert.ok(terminal.at>=schedule.target-1800 && terminal.at<=schedule.target+(resumeProbe?10000:4500),
      'exit must correlate with the authored programme stop, not an arbitrary UI interval')
   await hud.waitFor({state:'hidden'})
   await page.getByText('Sleep timer: Playback stopped',{exact:true}).waitFor()
 }
 await capture('real-timer-terminal')
 const requests=trackHttp.slice(requestStart)
 assert.ok(requests.some(r=>r.name==='A-master.m3u8'&&r.method==='GET'))
 assert.ok(requests.some(r=>/^A-video-.*\\.m4s$/.test(r.name)&&r.method==='GET'))
 assert.ok(!requests.some(r=>r.name.startsWith('B-')))
 return {phases,quiet,restored,schedule,initial,terminal,oldStall:expectOldStall,readability,resumeReceipt,requests}
}

"""+tail[end_idx:]
replace(""" const initial=await video.evaluate(v=>({time:v.currentTime,duration:v.duration,paused:v.paused}))
 assert.ok(schedule""", """ const initialMedia=await video.evaluate(v=>({time:v.currentTime,duration:v.duration,paused:v.paused}))
 assert.ok(schedule""")
replace("""Number.isFinite(initial.duration)&&initial.duration-initial.time""", """Number.isFinite(initialMedia.duration)&&initialMedia.duration-initialMedia.time""")
replace("""{phases,quiet,restored,schedule,initial,terminal,oldStall""", """{phases,quiet,restored,schedule,initialMedia,terminal,oldStall""")
sys.stdout.write(s)
