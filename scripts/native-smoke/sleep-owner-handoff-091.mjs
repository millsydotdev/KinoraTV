import assert from 'node:assert/strict'
import fs from 'node:fs'

export function evaluateOwnerHandoff091({ deadlineMs, observedAtMs, ownerA, ownerB, currentRoute, currentSource,
  beforeTime, afterTime, trustedEvents, timerBadgePresent, fixtureSegmentFetched }) {
  const beforeDeadlineAdvance = trustedEvents.some((event) => event.type === 'timeupdate'
    && event.at < deadlineMs && event.route === ownerB.route && event.source === ownerB.source && event.time > beforeTime)
  const advanced = trustedEvents.some((event) => event.type === 'timeupdate'
    && event.at >= deadlineMs && event.route === ownerB.route && event.source === ownerB.source && event.time > beforeTime)
  const stalePause = trustedEvents.some((event) => event.type === 'pause'
    && event.at >= deadlineMs && event.route === ownerB.route && event.source === ownerB.source)
  const valid = Number.isFinite(deadlineMs) && Number.isFinite(observedAtMs)
    && observedAtMs >= deadlineMs && observedAtMs <= deadlineMs + 10000
    && typeof ownerA.route === 'string' && ownerA.route.length > 0
    && typeof ownerA.source === 'string' && ownerA.source.length > 0
    && typeof ownerB.route === 'string' && ownerB.route.length > 0
    && typeof ownerB.source === 'string' && ownerB.source.length > 0
    && Number.isFinite(ownerB.admittedAtMs) && ownerB.admittedAtMs < deadlineMs - 5000
    && (ownerA.route !== ownerB.route || ownerA.source !== ownerB.source)
    && currentRoute === ownerB.route && currentSource === ownerB.source
    && Number.isFinite(beforeTime) && Number.isFinite(afterTime) && afterTime > beforeTime + 0.5
    && beforeDeadlineAdvance && advanced && !stalePause
    && trustedEvents.every((event) => event.type !== 'pause' || event.route !== ownerB.route || event.source !== ownerB.source)
    && timerBadgePresent === false && fixtureSegmentFetched === true
  return { passed: valid, outcome: valid ? 'owner B advanced after owner A deadline without pause' : 'timer owner handoff evidence incomplete or stale' }
}

const ownerId = (row) => `${row.source}~${[...row.key].map((ch) => /[A-Za-z0-9.-]/.test(ch) ? ch : `_${ch.codePointAt(0).toString(16)}_`).join('')}`
const routeFor = (row) => `/watch/${encodeURIComponent('channel:' + ownerId(row))}`

export async function runSleepOwnerHandoff091({ kind, S1, FX, go, until, js, jsAsync, addUrl, setValue,
  clickStableNative, pointerClickText, pressKey, capture, note, wait }) {
  assert.equal(kind, 'dev', 'Owner-handoff fixture requires isolated development binary')
  const refreshSelector = 'select[aria-label="Automatic refresh schedule"]'
  await go('/settings/sources')
  assert.ok(await until(`!!document.querySelector(${JSON.stringify(refreshSelector)})`, 15000), 'Refresh schedule control missing')
  await clickStableNative(refreshSelector, '091-handoff-manual-refresh', { route: '/settings/sources', nativeRefreshSelect: true })
  await pressKey('\uE010')
  await pressKey('\uE007')
  assert.equal(await until(`document.querySelector(${JSON.stringify(refreshSelector)})?.value==='manual'`, 5000), true)

  const aUrl = S1 + '/formats.m3u'
  const bUrl = S1 + '/long.m3u'
  assert.match(await addUrl(aUrl, '091 Handoff A') ?? '', /Playlist read: 7 channels/)
  assert.match(await addUrl(bUrl, '091 Handoff B') ?? '', /Playlist read: 1 channel/)
  const readOwner = async (url, name) => {
    const receipt = await jsAsync(`const done=arguments[arguments.length-1],url=arguments[0],name=arguments[1];
      window.__TAURI_INTERNALS__.invoke('read_saved_sources_receipt',{}).then(receipt=>{
        const rows=receipt?.sources?.filter(s=>s.url===url&&s.name===name)??[];
        if(receipt?.notice||rows.length!==1)return done(null);done({source:rows[0].id,channels:rows[0].channels.map(c=>({key:c.key,name:c.name,tvgId:c.tvgId}))})
      }).catch(()=>done(null))`, url, name)
    return receipt
  }
  const aReceipt = await readOwner(aUrl, '091 Handoff A')
  const bReceipt = await readOwner(bUrl, '091 Handoff B')
  assert.ok(aReceipt?.source && aReceipt.channels, 'Exact saved owner A unavailable')
  assert.ok(bReceipt?.source && bReceipt.channels, 'Exact saved owner B unavailable')
  const ownerAChannel = aReceipt.channels.filter((c) => c.tvgId === 'fm.live' && c.name === 'Format Live')
  const ownerBChannel = bReceipt.channels.filter((c) => c.name === 'Long Fixture Stream')
  assert.equal(ownerAChannel.length, 1)
  assert.equal(ownerBChannel.length, 1)
  const ownerA = { route: routeFor({ source: aReceipt.source, key: ownerAChannel[0].key }), source: '' }
  const ownerB = { route: routeFor({ source: bReceipt.source, key: ownerBChannel[0].key }), source: '' }
  assert.notEqual(ownerA.route, ownerB.route)

  const deadline = Math.floor(Date.now() / 1000) * 1000 + 120000
  const xmlTime = (t) => new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000'
  fs.writeFileSync(FX + '/sleep-091-handoff.xml', `<tv><channel id="fm.live"><display-name>Format Live</display-name></channel>
    <programme channel="fm.live" start="${xmlTime(deadline - 120000)}" stop="${xmlTime(deadline)}"><title>Handoff owner A timer</title></programme>
    <programme channel="fm.live" start="${xmlTime(deadline)}" stop="${xmlTime(deadline + 600000)}"><title>After handoff timer</title></programme></tv>`)
  assert.match(await addUrl(S1 + '/sleep-091-handoff.xml', '091 Handoff Guide', { guide: true }) ?? '', /Guide read: 1 channels?/)
  assert.ok(await until(`location.pathname==='/sources'`, 15000), 'Guide Add Source acknowledgement missing')

  const openCard = async (title, expectedOwner, label) => {
    await go('/live?view=channels')
    assert.ok(await until(`!!document.querySelector('input[aria-label="Filter channels or programmes"]')`, 15000))
    await setValue('input[aria-label="Filter channels or programmes"]', title)
    const id = ownerId(expectedOwner === ownerA ? { source: aReceipt.source, key: ownerAChannel[0].key } : { source: bReceipt.source, key: ownerBChannel[0].key })
    const selected = await until(`(()=>{const cards=[...document.querySelectorAll('a.channel-card-primary')].filter(a=>a.querySelector('.channel-wordmark')?.textContent.trim()===${JSON.stringify(title)});return cards.length===1?new URL(cards[0].href).searchParams.get('channel'):null})()`, 15000)
    assert.equal(selected, id, `Exact native card missing for ${title}`)
    await clickStableNative('a.channel-card-primary', label, { route: '/live?view=channels', text: title })
    assert.ok(await until(`location.pathname===${JSON.stringify(expectedOwner.route)}`, 10000), `${title} did not open through its native card`)
  }
  await openCard('Format Live', ownerA, '091-handoff-open-a')
  const admittedA = await until(`(()=>{const v=document.querySelector('video.player-video');return v&&v.currentSrc&&!v.paused&&v.readyState>=2&&v.videoWidth>0&&v.currentTime>1?{route:location.pathname,source:v.currentSrc,time:v.currentTime}:null})()`, 20000)
  assert.ok(admittedA, 'Owner A needs a real advancing decoder before timer arm')
  assert.equal(admittedA.route, ownerA.route)
  ownerA.source = admittedA.source
  await clickStableNative('[aria-label="Playback options"]', '091-handoff-a-options', { route: ownerA.route })
  await pointerClickText('button', 'End of show (Handoff owner A timer)')
  assert.ok(await until("!!document.querySelector('[data-testid=player-sleep-timer-badge]')", 5000), 'Owner A programme timer did not arm')
  assert.ok(deadline - Date.now() > 30000, 'Timer deadline too close for owner handoff')
  await js(`window.__091HandoffEvents=[];window.__091HandoffObserver=new AbortController();
    document.addEventListener('pause',e=>{const v=e.target;if(e.isTrusted&&v instanceof HTMLVideoElement)window.__091HandoffEvents.push({type:'pause',at:Date.now(),time:v.currentTime,source:v.currentSrc,route:location.pathname})},{capture:true,signal:window.__091HandoffObserver.signal});
    document.addEventListener('timeupdate',e=>{const v=e.target;if(e.isTrusted&&v instanceof HTMLVideoElement)window.__091HandoffEvents.push({type:'timeupdate',at:Date.now(),time:v.currentTime,source:v.currentSrc,route:location.pathname})},{capture:true,signal:window.__091HandoffObserver.signal});return true`)

  const fixtureLog = (process.env.KINORA_SMOKE_DIR ?? '/tmp/kinora-smoke') + '/fixture.log'
  const logOffset = fs.statSync(fixtureLog).size
  await openCard('Long Fixture Stream', ownerB, '091-handoff-open-b')
  const admittedB = await until(`(()=>{const v=document.querySelector('video.player-video');return v&&v.currentSrc&&!v.paused&&v.readyState>=2&&v.videoWidth>0&&v.currentTime>1?{route:location.pathname,source:v.currentSrc,time:v.currentTime,admittedAtMs:Date.now()}:null})()`, 25000)
  assert.ok(admittedB, 'Owner B needs actual advancing playback after the native card action')
  assert.equal(admittedB.route, ownerB.route)
  ownerB.source = admittedB.source
  ownerB.admittedAtMs = admittedB.admittedAtMs
  assert.notEqual(ownerB.source, ownerA.source)
  const beforeTime = admittedB.time
  await wait(Math.max(0, deadline + 4000 - Date.now()))
  const after = await js(`const v=document.querySelector('video.player-video');return {route:location.pathname,source:v?.currentSrc??'',time:v?.currentTime??NaN,paused:v?.paused??true,badge:!!document.querySelector('[data-testid=player-sleep-timer-badge]'),events:window.__091HandoffEvents??[],observedAt:Date.now()}`)
  const trace = fs.readFileSync(fixtureLog).subarray(logOffset).toString('utf8')
  const result = evaluateOwnerHandoff091({ deadlineMs: deadline, observedAtMs: after?.observedAt, ownerA, ownerB,
    currentRoute: after?.route, currentSource: after?.source, beforeTime,
    afterTime: after?.time, trustedEvents: after?.events ?? [], timerBadgePresent: after?.badge,
    fixtureSegmentFetched: / GET \/long\/seg\d+\.ts(?:[? ]|$)/.test(trace) })
  assert.ok(!after.paused, 'Owner B decoder did not remain active and unpaused')
  assert.ok(result.passed, JSON.stringify({ result, ownerA, ownerB, after }))
  await capture('091-native-owner-handoff.png')
  note('091 native owner A timer did not pause owner B', JSON.stringify({ result, deadline, ownerA, ownerB, after }))
  await js('window.__091HandoffObserver?.abort();return true')
}
