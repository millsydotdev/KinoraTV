"""Generate the authored native-shaped browser replay for the Player timer."""
import hashlib, subprocess, sys

repo, revision = sys.argv[1:]
path = 'scripts/e2e/guide-catch-up.browser.mjs'
raw = subprocess.check_output(['git','-C',repo,'show',f'{revision}:{path}'])
assert hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest() == 'e5f16f00ea784d20771fe0c49d6f9b0d7c735818', 'Review the current exact tracked browser fixture before regenerating'
s = raw.decode()

def replace(old, new):
 global s
 assert s.count(old)==1, old[:100]
 s=s.replace(old,new,1)

replace("const onlyScene = process.env.KINORA_GUIDE_E2E_SCENE ?? 'all'",
"""const onlyScene = 'settings-continuity'
const expectOldStall = process.env.KINORA_091_EXPECT_STALL === '1'""")
replace("""                  {...known,start:boot-15*60000,stop:boot+15*60000,title:'Owned C20 Now '+n},
                  {...known,start:boot+15*60000,stop:boot+45*60000,title:'Owned C20 Next '+n},""",
"""                  {...known,start:boot-15*60000,stop:boot+30000,title:'Owned timer programme '+n},
                  {...known,start:boot+30000,stop:boot+45*60000,title:'Owned following programme '+n},""")
replace("""        const fixtureClock = Date.parse(timeCases[scene]?.clock ?? '2026-12-12T12:00:00Z')
        await page.clock.setFixedTime(new Date(fixtureClock))
        await context.addInitScript(seedGuide, { version, videoRoute, scene, fixtureClock })""",
"""        const fixtureClock = Date.now()
        await context.addInitScript(seedGuide, { version, videoRoute, scene, fixtureClock })
        await context.addInitScript(() => {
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
replace("""    target, requests, admissions, residencyCore:""", """    target, requests, admissions, timerProgrammeStop: boot+30000, residencyCore:""")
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
 assert.ok(schedule.target-schedule.at>=15500 && schedule.target-schedule.at<=30000,
   'Fixture admission was too late for the actual programme deadline; retry with the authored show timing adjusted, not a product RED')
 assert.ok(Number.isFinite(initial.duration)&&initial.duration-initial.time>(schedule.target-schedule.at)/1000+5,
   'Authored decoder could end naturally first; provide exact longer owned C20 clip')
 await video.evaluate(v=>{
   window.owned091Ticks=[]
   v.addEventListener('timeupdate',()=>window.owned091Ticks.push(performance.now()))
 })
 await hit(arm)
 await hud.waitFor()
 await capture('real-end-of-show-timer-armed')
 await page.waitForFunction(({v,target,old})=>{
   return Date.now()>=target+(old?2500:-1800) && (old||v.paused)
 },{v:video,target:schedule.target,old:expectOldStall},{timeout:35000})
 const terminal=await video.evaluate(v=>({
   at:Date.now(),time:v.currentTime,duration:v.duration,paused:v.paused,ended:v.ended,name:v.currentSrc,
   tickCount:window.owned091Ticks.length,trace:window.c20ObservedMediaEvents,
 }))
 await exactAdmission()
 assert.equal(terminal.name,previous.attachedSource)
 assert.equal(terminal.ended,false,'natural end is not timer verification')
 assert.ok(terminal.tickCount>=12,'require a real actively advancing decoder, not a paused/demo fixture')
 const actualPauses=terminal.trace.filter(x=>x.name==='pause')
 if(expectOldStall){
   assert.equal(terminal.paused,false,'expected the exact old clock starvation, not a setup exception')
   assert.equal(await hud.count(),1)
   assert.equal(actualPauses.length,0)
 }else{
   assert.equal(terminal.paused,true)
   assert.equal(actualPauses.length,1)
   assert.ok(terminal.at>=schedule.target-1800 && terminal.at<=schedule.target+4500,
      'exit must correlate with the authored programme stop, not an arbitrary UI interval')
   await hud.waitFor({state:'hidden'})
   await page.getByText('Sleep timer: Playback stopped',{exact:true}).waitFor()
 }
 await capture('real-timer-terminal')
 const requests=trackHttp.slice(requestStart)
 assert.ok(requests.some(r=>r.name==='A-master.m3u8'&&r.method==='GET'))
 assert.ok(requests.some(r=>/^A-video-.*\\.m4s$/.test(r.name)&&r.method==='GET'))
 assert.ok(!requests.some(r=>r.name.startsWith('B-')))
 return {phases,quiet,restored,schedule,initial,terminal,oldStall:expectOldStall,requests}
}

"""+tail[end_idx:]
replace(""" const initial=await video.evaluate(v=>({time:v.currentTime,duration:v.duration,paused:v.paused}))
 assert.ok(schedule""", """ const initialMedia=await video.evaluate(v=>({time:v.currentTime,duration:v.duration,paused:v.paused}))
 assert.ok(schedule""")
replace("""Number.isFinite(initial.duration)&&initial.duration-initial.time""", """Number.isFinite(initialMedia.duration)&&initialMedia.duration-initialMedia.time""")
replace("""{phases,quiet,restored,schedule,initial,terminal,oldStall""", """{phases,quiet,restored,schedule,initialMedia,terminal,oldStall""")
sys.stdout.write(s)
