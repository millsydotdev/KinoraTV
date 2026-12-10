#!/usr/bin/env node
// Real Chromium check for the interface sound opt-out: the Settings control,
// the saved preference, the reload path and the AudioContext constructor count
// on a channel switch with the sound on and off. It drives Chrome over the
// DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4199)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9340)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-sound-opt-out-cdp-profile'
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')

mkdirSync(evidenceDir, { recursive: true })

const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock'], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
})
const chrome = spawn(chromeBin, [
  '--headless=new',
  `--remote-debugging-port=${chromePort}`,
  `--user-data-dir=${profileDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--hide-scrollbars',
  '--autoplay-policy=no-user-gesture-required',
  '--window-size=1440,900',
  'about:blank',
], { stdio: 'ignore' })

function connect(url) {
  const ws = new WebSocket(url)
  let nextId = 0
  const pending = new Map()
  ws.onmessage = (message) => {
    const data = JSON.parse(message.data)
    if (typeof data.id !== 'number' || !pending.has(data.id)) return
    const { resolve, reject } = pending.get(data.id)
    pending.delete(data.id)
    if (data.error) reject(new Error(`${data.error.message} (${data.error.code})`))
    else resolve(data.result)
  }
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  return { ws, send }
}

async function waitFor(check, label, timeoutMs = 30_000) {
  const started = Date.now()
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`)
    await delay(150)
  }
}

let cdp
let session

try {
  await waitFor(async () => fetch(origin).then((response) => response.ok, () => false), 'Vite dev server')
  const version = await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${chromePort}/json/version`).catch(() => null)
    return response?.ok ? response.json() : null
  }, 'Chromium DevTools endpoint')

  cdp = connect(version.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    if (cdp.ws.readyState === 1) return resolve()
    cdp.ws.onopen = resolve
    cdp.ws.onerror = () => reject(new Error('DevTools websocket failed'))
  })

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  session = attached.sessionId
  await cdp.send('Page.enable', {}, session)
  await cdp.send('Runtime.enable', {}, session)
  await cdp.send('Page.bringToFront', {}, session)

  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__audioContexts = 0
      const Original = window.AudioContext
      if (typeof Original === 'function') {
        const Wrapped = function (...args) {
          window.__audioContexts += 1
          return new Original(...args)
        }
        Wrapped.prototype = Original.prototype
        window.AudioContext = Wrapped
      }
    })()`,
  }, session)

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session)
    if (result.exceptionDetails) throw new Error(`Evaluate failed: ${result.exceptionDetails.text}`)
    return result.result.value
  }

  const navigate = async (url) => {
    await cdp.send('Page.navigate', { url }, session)
    await waitFor(() => evaluate('document.readyState === "complete"'), `load of ${url}`)
    await delay(500)
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  const seed = async () => {
    if (!(await evaluate('location.origin')).includes('127.0.0.1')) await navigate(`${origin}/`)
    await evaluate(`(() => {
      localStorage.clear()
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'default')
      localStorage.setItem('kinora.prefs.v2', JSON.stringify({ theme: 'slate', themeMode: 'slate', demoMode: true }))
      localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
        version: 2, status: 'completed', path: 'easy', step: 'done',
        interests: [], completedSteps: [], unresolvedRequirements: [], pendingOperations: [],
      }))
      return true
    })()`)
  }

  const switchState = () => evaluate(`(() => {
    const control = document.querySelector('button[role="switch"][aria-label="Interface sounds"]')
    return {
      present: Boolean(control),
      checked: control?.getAttribute('aria-checked') ?? null,
      heading: document.querySelector('h1')?.textContent?.trim() ?? null,
      description: control?.closest('.settings-row')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 160) ?? null,
    }
  })()`)

  const storedPref = () => evaluate(`(() => {
    try { return JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? 'null') } catch { return null }
  })()`)

  const tuneSecondChannel = async () => {
    await returnToLive()
    const clicked = await evaluate(`(() => {
      const buttons = [...document.querySelectorAll('.guide-channel-tune')]
      const target = buttons[1] ?? buttons[0]
      if (!target) return null
      target.click()
      return target.getAttribute('aria-label')
    })()`)
    assert.ok(clicked, 'live: a channel can be tuned')
    await delay(1200)
    return clicked
  }

  const returnToLive = async () => {
    await navigate(`${origin}/live`)
    await waitFor(() => evaluate('document.querySelectorAll(".guide-channel-tune").length > 0'), 'the Live TV channel list')
    await delay(400)
  }

  await seed()

  // 1. The default is on, and a channel switch constructs an audio context.
  await tuneSecondChannel()
  const onCount = await evaluate('window.__audioContexts')
  await screenshot('sound-default-on-live-1440x900.png')
  console.log(`MEASURE sound on: AudioContext constructions after a channel switch ${onCount}`)

  // 2. Settings offers the opt-out, and turning it off is saved.
  await navigate(`${origin}/settings/audio`)
  await waitFor(() => evaluate('!!document.querySelector("button[role=switch][aria-label=\\"Interface sounds\\"]")'), 'the interface sound switch')
  const before = await switchState()
  assert.equal(before.present, true, 'settings: the interface sound control exists')
  assert.equal(before.checked, 'true', 'settings: interface sounds start on')
  assert.match(before.heading ?? '', /Settings/i, 'settings: the Audio section is open')
  await screenshot('sound-opt-out-setting-on-1440x900.png')
  await evaluate(`document.querySelector('button[role="switch"][aria-label="Interface sounds"]').click()`)
  await delay(500)
  const after = await switchState()
  assert.equal(after.checked, 'false', 'settings: the control turns off')
  const savedOff = await storedPref()
  assert.equal(savedOff?.soundFeedback, false, 'settings: the opt-out is saved')
  await screenshot('sound-opt-out-setting-off-1440x900.png')

  // 3. After a reload the opt-out holds.
  await tuneSecondChannel()
  const offCount = await evaluate('window.__audioContexts')
  console.log(`MEASURE sound off after reload: AudioContext constructions after a channel switch ${offCount}`)
  assert.equal((await storedPref())?.soundFeedback, false, 'reload: the opt-out is still saved')
  await navigate(`${origin}/settings/audio`)
  await waitFor(() => evaluate('!!document.querySelector("button[role=switch][aria-label=\\"Interface sounds\\"]")'), 'the interface sound switch')
  const reloadedSwitch = await switchState()
  assert.equal(reloadedSwitch.checked, 'false', 'reload: the control still reads off')

  // 4. Turning it back on restores the preference and the control.
  await evaluate(`document.querySelector('button[role="switch"][aria-label="Interface sounds"]').click()`)
  await delay(500)
  const restored = await switchState()
  assert.equal(restored.checked, 'true', 'settings: the sound path can be restored')
  await tuneSecondChannel()
  const restoredCount = await evaluate('window.__audioContexts')
  console.log(`MEASURE sound restored: AudioContext constructions after a channel switch ${restoredCount}`)
  assert.equal((await storedPref())?.soundFeedback, true, 'restore: the preference is saved again')

  if (onCount > 0) {
    assert.equal(offCount, 0, 'the opt-out stops the audio context from being constructed')
    assert.ok(restoredCount > 0, 'the restored setting constructs the audio context again')
    console.log(`PASS: interface sounds start on, the Settings opt-out is saved and survives a reload, and the opt-out stops the audio context from being built on a channel switch.`)
  } else {
    console.log(`PARTIAL: the Settings opt-out is present, saved, survives a reload and can be restored. A demo channel switch built no AudioContext even with the sound on, because a browser dev build has no Rust stream, so the silent path cannot be compared in this run.`)
  }
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
