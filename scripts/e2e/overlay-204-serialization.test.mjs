import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { serialize091PreWakeReceipt } from '../native-smoke/diagnostic-receipts.mjs'

test('notice browser callback receives computed boundary as serialized data', async () => {
  const source = readFileSync(new URL('./notification-undo-priority.browser.mjs', import.meta.url), 'utf8')
  const start = source.indexOf('async(el,{touch,measuredTop,boundary})=>')
  // Locate the actual evaluate argument, including its closing brace.
  const close = source.indexOf('},{touch,measuredTop,boundary})', start)
  assert.ok(start >= 0 && close > start)
  const callback = source.slice(start, close + 1)
  assert.doesNotMatch(callback, /noticeBoundaryY\s*\(/)
  assert.ok(source.includes('const boundary=noticeBoundaryY(measuredTop,touch)'))
  const serialized = runInNewContext('(' + callback + ')')
  await assert.rejects(serialized({closest:()=>null}, {touch:true,measuredTop:164,boundary:{y:153,innerY:165}}),
    /No exact physical Notification Center owner/)
})

test('focus receipts preserve element state without serializing notification text or accessible names', () => {
  const source = readFileSync(new URL('./notification-undo-priority.browser.mjs', import.meta.url), 'utf8')
  const start = source.indexOf('const describe=node=>')
  const end = source.indexOf('\n        const events=[]', start)
  assert.ok(start >= 0 && end > start)
  const expression = source.slice(start + 'const describe='.length, end).trim()
  const FakeElement = class {
    nodeType = 1
    tagName = 'BUTTON'
    id = 'fixture-notice-action'
    className = 'ds-notif-action'
    parentElement = null
    inert = false
    hidden = false
    textContent = 'Private notification body should not be recorded'
    getAttribute(name) {
      if (name === 'aria-label') return 'Private accessible action name should not be recorded'
      if (name === 'role') return 'button'
      return null
    }
    matches() { return false }
    getBoundingClientRect() { return { x: 2, y: 3, width: 20, height: 10 } }
  }
  const target = new FakeElement()
  const describe = runInNewContext(`(${expression})`, {
    Element: FakeElement,
    HTMLElement: FakeElement,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    id: () => 'focus-node-1',
  })
  const receipt = JSON.stringify({ active: describe(target), target: describe(target) })
  assert.doesNotMatch(receipt, /Private notification body|Private accessible action name/)
  assert.match(receipt, /focus-node-1/)
  assert.match(receipt, /ds-notif-action/)
})

test('091 browser receipt uses the production sanitizer before it reaches the native log', () => {
  const source = readFileSync(new URL('../native-smoke/smoke.mjs', import.meta.url), 'utf8')
  const start = source.indexOf("const reveal091=async(label='programme-hud')=>")
  const end = source.indexOf("    await reveal091('initial-control-hub')", start)
  assert.ok(start >= 0 && end > start)
  const receiptPath = source.slice(start, end)
  assert.match(receiptPath, /serialize091PreWakeReceipt\.toString\(\)/)
  assert.match(receiptPath, /recoveryText:stage\?\.textContent/)
  assert.match(receiptPath, /fallbackNoticeText:document\.querySelector/)
  assert.match(receiptPath, /label:active\.getAttribute\('aria-label'\)/)
  assert.match(receiptPath, /text:active\.textContent/)
  assert.match(receiptPath, /fallbackNoticePresent:!!document\.querySelector/)
  assert.match(receiptPath, /retryButtonEnabled:!!retry&&!retry\.disabled/)
  assert.match(receiptPath, /sameNightSource:e\.src===window\.__091NightSource/)
  assert.match(receiptPath, /admissionRetirements:window\.__091AdmissionRetirements\?\?\[\]/)
  assert.match(receiptPath, /note\('091 actual HUD pre-wake visibility state',JSON\.stringify\(\{savedOwnerUnchanged/)
})

test('091 actual receipt serializer drops adversarial dynamic recovery, live, retry, source and focus strings', () => {
  const serialize = runInNewContext(`(${serialize091PreWakeReceipt.toString()})`)
  const privateText = [
    'PRIVATE_RECOVERY_COPY', 'PRIVATE_CHANNEL_FALLBACK', 'PRIVATE_LIVE_STATUS',
    'PRIVATE_RETRY_LABEL', 'PRIVATE_ACCESSIBLE_LABEL', 'PRIVATE_FOCUSED_TEXT',
    'PRIVATE_SOURCE_ADDRESS', 'PRIVATE_ROUTE_FRAGMENT',
  ]
  const receipt = JSON.parse(JSON.stringify(serialize({
    routeMatches: true,
    route: privateText[7],
    playerCount: 1,
    videoCount: 1,
    sameNightPlayer: true,
    sameNightVideo: true,
    sameNightSource: true,
    hasSource: true,
    currentSrc: privateText[6],
    video: { hasSource: true, ready: 4, network: 2, paused: false, seeking: false, time: 14.25, width: 1920, height: 1080, error: null },
    controlsHidden: true,
    bottom: { display: 'block', visibility: 'visible', opacity: 0, pointerEvents: 'none' },
    recoveryPhase: 'connecting',
    recoveryText: privateText[0],
    recoveryStagePresent: true,
    fallbackNoticePresent: true,
    fallbackNoticeText: privateText[1],
    liveStatusPresent: true,
    liveStatusText: privateText[2],
    retryButtonPresent: true,
    retryButtonEnabled: true,
    retryText: privateText[3],
    active: {
      tag: 'BUTTON', hasId: true, label: privateText[4], text: privateText[5],
      focusable: true, inPlayer: true, isBody: false, isDocumentElement: false,
    },
    drawerCount: 0,
    menuCount: 0,
    preOwnerPresent: true,
    events: [{
      type: 'timeupdate', src: privateText[6], hasSource: true, sameNightVideo: true, sameNightSource: true,
      time: 14.25, ready: 4, network: 2, paused: false, seeking: false, width: 1920, height: 1080, error: null, at: 172.5,
    }],
    mediaEventMark: 7,
  })))
  const serialized = JSON.stringify(receipt)
  for (const value of privateText) assert.ok(!serialized.includes(value), `receipt leaked ${value}`)
  assert.equal(receipt.recoveryPhase, 'connecting')
  assert.equal(receipt.retryButtonEnabled, true)
  assert.deepEqual(receipt.video, { hasSource: true, ready: 4, network: 2, paused: false, seeking: false, time: 14.25, width: 1920, height: 1080, error: null })
  assert.deepEqual(receipt.active, { tag: 'BUTTON', hasId: true, focusable: true, inPlayer: true, isBody: false, isDocumentElement: false })
  assert.deepEqual(receipt.events[0], {
    type: 'timeupdate', hasSource: true, sameNightVideo: true, sameNightSource: true,
    time: 14.25, ready: 4, network: 2, paused: false, seeking: false, width: 1920, height: 1080, error: null, at: 172.5,
  })
})

test('091 retirement receipt projection keeps only fixed failure stages and boolean owner predicates', () => {
  const serialize = runInNewContext(`(${serialize091PreWakeReceipt.toString()})`)
  const privateValues = ['PRIVATE_OWNER_LABEL', 'PRIVATE_CHANNEL_ID', 'PRIVATE_STREAM_URL', 'PRIVATE_ARBITRARY_NESTED_DATA']
  const receipt = JSON.parse(JSON.stringify(serialize({
    admissionRetirements: Array.from({ length: 11 }, (_, index) => ({
      event: 'live-admission-retired', monotonicMs: index + 0.5, nightMode: index === 0,
      admission: {
        failedAt: index === 0 ? 'source-admission-rejected' : privateValues[0],
        progressAdmissionCurrent: false,
        streamPresent: true,
        streamUrl: privateValues[2],
        channelId: privateValues[1],
        privateNested: { text: privateValues[3] },
      },
      sourceOwner: {
        generationCurrent: true,
        capturedOwnerCurrent: false,
        retained: false,
        sourceRowSnapshotUnique: true,
        currentSourceRowUnique: true,
        sourceRowSameIdentity: index === 0,
        channelCollectionSameIdentity: index === 0,
        capturedChannelOccurrenceUnique: true,
        currentChannelOccurrenceUnique: index === 0,
        sourceSnapshotCurrent: true,
        sourceRowStateOnlyShape: true,
        sourceRowLineageCurrent: true,
        channelSnapshotCurrent: true,
        pairingAuthorityCurrent: true,
        sourceMutationKind: index === 0 ? 'selected-row-state-only' : privateValues[0],
        privateLabel: privateValues[0],
        privateNested: { text: privateValues[3] },
      },
      decoder: { connected: true, readyState: 0, networkState: 3, paused: true, hasCurrentSource: false, currentTime: 0 },
      userFacingText: privateValues[3],
    })),
  })))
  const serialized = JSON.stringify(receipt)
  for (const value of privateValues) assert.ok(!serialized.includes(value), `retirement receipt leaked ${value}`)
  assert.equal(receipt.admissionRetirementCount, 8)
  assert.equal(receipt.admissionRetirements.length, 8)
  assert.deepEqual(receipt.admissionRetirements[0], {
    order: 1,
    event: 'live-admission-retired',
    monotonicMs: 0.5,
    nightMode: true,
    failedAt: 'source-admission-rejected',
    admission: {
      progressAdmissionCurrent: false, streamPresent: true, streamRefMatches: null, streamUrlMatches: null,
      liveKindMatches: null, sourceAdmissionResult: null, stalkerPublicationCurrent: null,
      profileOwnerCurrent: null, profileEpochCurrent: null, activeStreamIdentityCurrent: null,
      decoderRefPresent: null, decoderConnected: null,
    },
    sourceOwner: {
      generationCurrent: true, ownerPresent: null, capturedOwnerCurrent: false, channelIndexCurrent: null,
      playlistSnapshotCurrent: null, profileSnapshotCurrent: null, playlistAuthorityCurrent: null,
      profileWriteAllowed: null, targetMatchesChannel: null, resolvedChannelMatches: null,
      admittedPlaylistOccurrenceMatches: null, liveIndexOccurrenceMatches: null, pairingRevisionAbsent: null, retained: false,
      sourceRowSnapshotUnique: true, currentSourceRowUnique: true, sourceRowSameIdentity: true,
      channelCollectionSameIdentity: true, capturedChannelOccurrenceUnique: true,
      currentChannelOccurrenceUnique: true, sourceSnapshotCurrent: true,
      sourceRowStateOnlyShape: true,
      sourceRowLineageCurrent: true,
      channelSnapshotCurrent: true, pairingAuthorityCurrent: true,
      sourceMutationKind: 'selected-row-state-only',
    },
    decoder: {
      connected: true, readyState: 0, networkState: 3, paused: true, seeking: null, hasCurrentSource: false,
      currentTime: 0, width: null, height: null, errorCode: null,
    },
  })
  assert.equal(receipt.admissionRetirements[1].failedAt, 'other')
  assert.equal(receipt.admissionRetirements[1].sourceOwner.sourceMutationKind, 'unknown')
})
