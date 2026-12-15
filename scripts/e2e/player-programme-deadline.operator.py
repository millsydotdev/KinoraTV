import hashlib,sys
from pathlib import Path
raw=Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(raw).hexdigest()=='8a3384f19534375272a1a3681ad13316b7c2a6e8e3d38c5da4387c0e1a52e2be'
s=raw.decode()
def swap(a,b):
 global s
 assert s.count(a)==1, a[:100]
 s=s.replace(a,b,1)

swap("""const expectOldStall = process.env.KINORA_091_EXPECT_STALL === '1'""",
"""const entry091 = process.env.KINORA_091_ARM_ENTRY ?? 'hub'
const expectation091 = process.env.KINORA_091_DEADLINE_CASE ?? 'precise'
assert(['hub','legacy'].includes(entry091))
assert(['early-old','preset-old','precise','cancelled'].includes(expectation091))
assert(expectation091!=='early-old'||entry091==='legacy')
assert(expectation091!=='preset-old'||entry091==='hub')""")

swap(""" // Use the legacy Playback options entry, not the independently queued Control Hub duration fix.
 await openOptions()
 const arm=scope.filter({hasText:/^End of show \\(Owned timer programme 000\\)$/i})
 await arm.waitFor()""",
""" const hubOpener=page.getByTestId('player-control-hub-btn')
 const closeHub=page.getByRole('button',{name:'Close Playback Control Hub',exact:true})
 let arm
 if(entry091==='hub'){
   await hit(hubOpener)
   await hit(page.getByTestId('pch-cat-playback'))
   const section=page.getByTestId('pch-sub-playback')
   arm=section.getByRole('button',{name:expectation091==='preset-old'?/^End of Show$/i:/^End of show \\(Owned timer programme 000\\)$/i})
   if(expectation091!=='preset-old')await section.getByText(/^Owned timer programme 000 · Scheduled end /).waitFor()
 }else{
   await openOptions()
   arm=scope.filter({hasText:/^End of show \\(Owned timer programme 000\\)$/i})
 }
 await arm.waitFor()""")
begin=s.index(' await video.evaluate(v=>{\n   window.owned091Ticks=[]\n',s.index(' const hubOpener='))
end=s.index(" await capture('real-timer-terminal')",begin)
s=s[:begin]+""" await video.evaluate((v,target)=>{
   const owned={ticks:0,before:[],pauses:[]}
   window.strict091=owned
   v.addEventListener('timeupdate',()=>{owned.ticks++})
   const pause=v.pause
   v.pause=function(...args){
     owned.pauses.push({at:Date.now(),time:v.currentTime,wasPaused:v.paused})
     return pause.apply(this,args)
   }
   const sample=()=>{
     const at=Date.now()
     if(at>=target-1000&&at<target&&!v.paused&&!v.ended){
       owned.before.push({at,time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames})
     }
     if(at<target)requestAnimationFrame(sample)
   }
   requestAnimationFrame(sample)
 },schedule.target)
 await hit(arm)
 await hud.waitFor()
 if(entry091==='hub'){
   if(expectation091==='preset-old'){
     assert.match(await hud.getAttribute('aria-label'),/in 30 minutes/)
   }else{
     assert.match(await hud.getAttribute('aria-label'),/in 1 minutes?/)
     assert.equal(await arm.getAttribute('aria-pressed'),'true')
     for(const preset of ['Off','30m']){
       assert.equal(await page.getByTestId('pch-sub-playback').getByRole('button',{name:preset,exact:true}).getAttribute('aria-pressed'),'false')
     }
   }
   await hit(closeHub)
   await closeHub.waitFor({state:'hidden'})
   assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('data-testid')),'player-control-hub-btn')
 }
 await capture('real-end-of-show-timer-armed')
 if(expectation091==='cancelled'){
   await hit(hud)
   await hud.waitFor({state:'hidden'})
 }
 const expectContinues=['preset-old','cancelled'].includes(expectation091)
 await page.waitForFunction(({v,target,expectContinues})=>{
   return expectContinues ? Date.now()>=target+1800 && !v.paused : v.paused
 },{v:video,target:schedule.target,expectContinues},{timeout:35000})
 const terminal=await video.evaluate(v=>({
   at:Date.now(),time:v.currentTime,duration:v.duration,paused:v.paused,ended:v.ended,name:v.currentSrc,
   ...window.strict091,trace:window.c20ObservedMediaEvents,
 }))
 await exactAdmission()
 assert.equal(terminal.name,previous.attachedSource)
 assert.equal(terminal.ended,false)
 assert.ok(terminal.ticks>=10 && terminal.duration-terminal.time>2,'require real active decoder with natural end still in the future')
 const pauses=terminal.trace.filter(x=>x.name==='pause')
 if(expectContinues){
   assert.ok(terminal.pauses.length===0&&pauses.length===0)
   assert.equal(await hud.count(),expectation091==='preset-old'?1:0)
 }else{
   assert.equal(terminal.pauses.length,1)
   assert.equal(pauses.length,1)
   assert.equal(terminal.pauses[0].wasPaused,false)
   if(expectation091==='early-old'){
     assert.ok(terminal.pauses[0].at<schedule.target,'ordinary old path must actually call pause before the authored stop')
   }else{
     assert.ok(terminal.pauses[0].at>=schedule.target && terminal.pauses[0].at<=schedule.target+4500,
       'the exact owned decoder must not be paused before the scheduled millisecond')
     assert.ok(terminal.before.some(x=>x.at>=schedule.target-130),'same decoder must still be playing within 130ms of the actual cutoff')
     assert.ok(terminal.before.at(-1)?.time>terminal.before[0]?.time,'same decoder advanced during the closing second')
   }
   await hud.waitFor({state:'hidden'})
   await page.getByText('Sleep timer: Playback stopped',{exact:true}).waitFor()
 }
"""+s[end:]
swap("oldStall:expectOldStall,requests","entry091,expectation091,requests")

# Rolling, real-segment fixture and explicit delayed negative for the programme contract.
swap("assert(['early-old','preset-old','precise','cancelled'].includes(expectation091))\n", "assert(['early-old','preset-old','precise','cancelled','delayed'].includes(expectation091))\n")
swap('let trackAssets=new Map(), trackHttp=[]\n', "let trackAssets=new Map(), trackHttp=[]\nconst publishMovingLive = process.env.KINORA_091_MOVING_LIVE === '1'\nlet liveFixtureStart\nconst liveStats={advertised:0,manifestReads:0,allSegmentsAvailable:0}\nfunction movingPlaylist(name, originBytes){\n if(!publishMovingLive || !/^A-(video|english|german)\\.m3u8$/.test(name))return originBytes\n liveFixtureStart ??= Date.now()\n const text=originBytes.toString('utf8')\n const middle=text.indexOf('#EXTINF:')\n assert.notEqual(middle,-1)\n const prefix=text.slice(0,middle).replace('#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-PLAYLIST-TYPE:EVENT\\n#EXT-X-START:TIME-OFFSET=-2.3,PRECISE=YES')\n const clips=text.slice(middle).match(/#EXTINF:[^\\r\\n]+\\r?\\n[^#\\r\\n]+/g)\n const n=Math.min(clips.length,4+Math.floor((Date.now()-liveFixtureStart)/2000))\n liveStats.manifestReads++\n liveStats.advertised=Math.max(liveStats.advertised,n)\n liveStats.allSegmentsAvailable=clips.length\n return Buffer.from(prefix+clips.slice(0,n).join('\\n')+'\\n')\n}\n")
swap('      const name=pathname.slice(trackAssetPath.length), bytes=trackAssets.get(name)\n', '      const name=pathname.slice(trackAssetPath.length), original=trackAssets.get(name), bytes=original&&movingPlaylist(name,original)\n')
swap(" let arm\n if(entry091==='hub'){\n   await hit(hubOpener)\n   await hit(page.getByTestId('pch-cat-playback'))\n   const section=page.getByTestId('pch-sub-playback')\n   arm=section.getByRole('button',{name:expectation091==='preset-old'?/^End of Show$/i:/^End of show \\(Owned timer programme 000\\)$/i})\n   if(expectation091!=='preset-old')await section.getByText(/^Owned timer programme 000 · Scheduled end /).waitFor()\n }else{\n   await openOptions()\n   arm=scope.filter({hasText:/^End of show \\(Owned timer programme 000\\)$/i})\n }\n await arm.waitFor()\n const schedule=await page.evaluate(()=>({target:window.guideFixture.timerProgrammeStop,at:Date.now()}))\n const initialMedia=await video.evaluate(v=>({time:v.currentTime,duration:v.duration,paused:v.paused}))\n assert.ok(schedule.target-schedule.at>=15500 && schedule.target-schedule.at<=30000,\n   'Fixture admission was too late for the actual programme deadline; retry with the authored show timing adjusted, not a product RED')\n assert.ok(Number.isFinite(initialMedia.duration)&&initialMedia.duration-initialMedia.time>(schedule.target-schedule.at)/1000+5,\n   'Authored decoder could end naturally first; provide exact longer owned C20 clip')\n", " let arm\n if(entry091==='hub'){\n   await hit(hubOpener)\n   await hit(page.getByTestId('pch-cat-playback'))\n   const section=page.getByTestId('pch-sub-playback')\n   if(expectation091==='delayed'){\n     assert.equal(publishMovingLive,false)\n     const unavailable=section.getByRole('button',{name:/^End of show$/i})\n     await unavailable.waitFor()\n     assert.equal(await unavailable.isDisabled(),true)\n     assert.equal(await hud.count(),0)\n     await capture('delayed-programme-timer-unavailable')\n     assert.deepEqual(await page.evaluate(()=>window.c20ObservedMediaEvents),[])\n     return {entry091,expectation091,delayedControlDisabled:true,trackRequests:trackHttp.slice(requestStart)}\n   }\n   arm=section.getByRole('button',{name:expectation091==='preset-old'?/^End of Show$/i:/^End of show \\(Owned timer programme 000\\)$/i})\n   if(expectation091!=='preset-old')await section.getByText(/^Owned timer programme 000 · Scheduled end /).waitFor()\n }else{\n   await openOptions()\n   arm=scope.filter({hasText:/^End of show \\(Owned timer programme 000\\)$/i})\n }\n await arm.waitFor()\n const schedule=await page.evaluate(()=>({target:window.guideFixture.timerProgrammeStop,at:Date.now()}))\n const initialMedia=await video.evaluate(v=>({time:v.currentTime,duration:v.duration,paused:v.paused}))\n assert.ok(schedule.target-schedule.at>=15500 && schedule.target-schedule.at<=30000,\n   'Fixture admission was too late for the actual programme deadline; retry with the authored show timing adjusted, not a product RED')\n if(publishMovingLive){\n   assert.ok(liveStats.manifestReads>0 && liveStats.allSegmentsAvailable*2-initialMedia.time>(schedule.target-schedule.at)/1000+5,'source must have authored media well past the end')\n }else{\n assert.ok(Number.isFinite(initialMedia.duration)&&initialMedia.duration-initialMedia.time>(schedule.target-schedule.at)/1000+5,\n   'Authored decoder could end naturally first; provide exact longer owned C20 clip')\n }\n")
swap(" assert.ok(terminal.ticks>=10 && terminal.duration-terminal.time>2,'require real active decoder with natural end still in the future')\n", " assert.ok(terminal.ticks>=10)\n if(publishMovingLive){\n   assert.ok(liveStats.manifestReads>=5 && liveStats.advertised>5 && liveStats.allSegmentsAvailable*2-terminal.time>2,'moving live playlists must have supplied advancing authored segments and not end naturally')\n   terminal.movingLiveManifest={...liveStats}\n }else{\n   assert.ok(terminal.duration-terminal.time>2,'require real active decoder with natural end still in the future')\n }\n")
swap("assert.ok(!state.ended && (state.duration===null || state.duration-state.time>.8), label+': 44s authored stream expired; rerun with longer authored A wrapping the same real fixtures, not a false continuity failure')", "assert.ok(!state.ended && (publishMovingLive || state.duration===null || state.duration-state.time>.8), label+': authored decoder should still be running')")
sys.stdout.write(s)
