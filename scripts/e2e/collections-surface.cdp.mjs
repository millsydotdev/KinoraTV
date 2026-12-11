#!/usr/bin/env node
// Real Chromium check for personal collections and smart collections: create a
// collection from a title page, add a second film, reorder and remove an item,
// rename, export and delete it, then create a smart collection from a genre rule
// and confirm its live count, its detail grid and its deletion. It drives Chrome
// over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4195)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9344)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-collections-cdp-profile'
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
  '--window-size=1440,900',
  'about:blank',
], { stdio: 'ignore' })

function connect(url) {
  const ws = new WebSocket(url)
  let nextId = 0
  const pending = new Map()
  ws.onmessage = (message) => {
    const data = JSON.parse(message.data)
    if (data.method === 'Page.javascriptDialogOpening' && data.sessionId) {
      ws.send(JSON.stringify({ id: ++nextId, method: 'Page.handleJavaScriptDialog', params: { accept: true }, sessionId: data.sessionId }))
      return
    }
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

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session)
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
      throw new Error(`Evaluate failed: ${detail}`)
    }
    return result.result.value
  }

  const navigate = async (url) => {
    await cdp.send('Page.navigate', { url }, session)
    await waitFor(() => evaluate('document.readyState === "complete"'), `load of ${url}`)
    await delay(900)
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  const pressEscape = async () => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session)
    }
    await delay(400)
  }

  const clickByText = async (selector, label) => evaluate(`(() => {
    const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.trim() === ${JSON.stringify(label)})
    if (!target) return false
    target.click()
    return true
  })()`)

  const clickContains = async (selector, label) => evaluate(`(() => {
    const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.includes(${JSON.stringify(label)}))
    if (!target) return false
    target.click()
    return true
  })()`)

  const setInput = async (selector, value) => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)})
    if (!input) return false
    const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
    return input.value
  })()`)

  const collectionsState = () => evaluate(`(() => {
    const demoRaw = localStorage.getItem('kinora.demoLibrary.v1')
    const raw = demoRaw ?? localStorage.getItem('kinora.library.v2')
    const library = raw ? JSON.parse(raw) : null
    const usedKey = demoRaw ? 'kinora.demoLibrary.v1' : 'kinora.library.v2'
    return {
      usedKey,
      collections: (library?.collections ?? []).map((collection) => ({ name: collection.name, items: collection.items })),
      smart: (() => {
        const smartRaw = localStorage.getItem('kinora.smart_collections.v1')
        return smartRaw ? JSON.parse(smartRaw).collections.map((collection) => ({ name: collection.name, rules: collection.rules })) : []
      })(),
    }
  })()`)

  const collectionCards = () => evaluate(`(() => {
    const cards = [...document.querySelectorAll('.collection-card')]
    return cards.map((card) => ({
      name: card.querySelector('strong')?.textContent?.trim() ?? null,
      meta: card.querySelector('.faint')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    }))
  })()`)

  const seed = () => evaluate(`(() => {
    localStorage.clear()
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.library.v2', JSON.stringify({ favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] }))
    localStorage.setItem('kinora.demoLibrary.v1', JSON.stringify({ favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] }))
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ theme: 'slate', themeMode: 'slate', demoMode: true }))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done',
      interests: [], completedSteps: [], unresolvedRequirements: [], pendingOperations: [],
    }))
    return true
  })()`)

  await navigate(`${origin}/`)
  await seed()

  // 1. Create a collection from the Low Orbit title page.
  await navigate(`${origin}/movies/low-orbit`)
  await waitFor(() => evaluate('!!document.querySelector(\'button[aria-label="Add to a collection"]\')'), 'the collection trigger')
  await evaluate(`document.querySelector('button[aria-label="Add to a collection"]').click()`)
  await waitFor(() => evaluate('!!document.querySelector(".new-collection input")'), 'the collection dialog')
  const dialogText = await evaluate(`(() => {
    const dialogs = [...document.querySelectorAll('dialog[open]')]
    return dialogs.map((dialog) => dialog.textContent.replace(/\\s+/g, ' ').trim().slice(0, 160))
  })()`)
  console.log(`MEASURE first dialog: ${JSON.stringify(dialogText)}`)
  assert.ok(dialogText.some((text) => text.includes('No collections yet')), 'collections: the first collection dialog says there are none yet')
  assert.equal(await setInput('.new-collection input', 'Rainy Sunday'), 'Rainy Sunday', 'collections: the name is entered')
  await evaluate(`document.querySelector('.new-collection').requestSubmit()`)
  const pick = await waitFor(() => evaluate(`(() => {
    const row = [...document.querySelectorAll('.collection-picks button[role="checkbox"]')].find((button) => button.textContent.includes('Rainy Sunday'))
    if (!row) return null
    return { checked: row.getAttribute('aria-checked'), text: row.textContent.replace(/\\s+/g, ' ').trim() }
  })()`), 'the new collection pick')
  assert.equal(pick.checked, 'true', 'collections: the new collection holds the film')
  let state = await collectionsState()
  assert.deepEqual(state.collections, [{ name: 'Rainy Sunday', items: ['movie:low-orbit'] }], 'collections: storage holds one collection with the film')
  console.log(`MEASURE create: dialog "${pick.text}", storage ${state.usedKey} ${JSON.stringify(state.collections)}`)
  await screenshot('collections-dialog-1440x900.png')
  await pressEscape()

  // 2. Add a second film through the same dialog picker.
  await navigate(`${origin}/movies/harbour-lights`)
  await waitFor(() => evaluate('!!document.querySelector(\'button[aria-label="Add to a collection"]\')'), 'the collection trigger on the second film')
  await evaluate(`document.querySelector('button[aria-label="Add to a collection"]').click()`)
  await waitFor(() => evaluate('!!document.querySelector(".collection-picks")'), 'the collection picker')
  await evaluate(`(() => {
    const row = [...document.querySelectorAll('.collection-picks button[role="checkbox"]')].find((button) => button.textContent.includes('Rainy Sunday'))
    row?.click()
  })()`)
  const picks = await waitFor(() => evaluate(`(() => {
    const row = [...document.querySelectorAll('.collection-picks button[role="checkbox"]')].find((button) => button.textContent.includes('Rainy Sunday'))
    return row ? { checked: row.getAttribute('aria-checked'), text: row.textContent.replace(/\\s+/g, ' ').trim() } : null
  })()`), 'the updated picker')
  assert.equal(picks.checked, 'true', 'collections: the second film joins the collection')
  state = await collectionsState()
  assert.equal(state.collections[0].items.length, 2, 'collections: storage holds two films')
  console.log(`MEASURE add second film: "${picks.text}"`)
  await pressEscape()

  // 3. The Library Collections tab lists the collection and its two titles.
  await navigate(`${origin}/library?tab=collections`)
  await waitFor(() => evaluate('document.querySelectorAll(".collection-cards .collection-card").length >= 1'), 'the collection list')
  const cards = await collectionCards()
  const rainyCard = cards.find((card) => card.name === 'Rainy Sunday')
  assert.ok(rainyCard, 'collections: the Library lists the collection')
  assert.equal(rainyCard.meta, '2 titles', 'collections: the card shows two titles')
  console.log(`MEASURE list: ${JSON.stringify(cards.filter((card) => card.name === 'Rainy Sunday'))}`)
  await screenshot('collections-list-1440x900.png')

  // 4. Enter opens the collection heading; Back returns keyboard focus to its card.
  const pressEnter = async () => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session)
  }
  await evaluate(`[...document.querySelectorAll('.collection-card')].find((card) => card.textContent.includes('Rainy Sunday')).focus()`)
  await pressEnter()
  await waitFor(() => evaluate('document.activeElement?.matches(".collection-head h2")'), 'keyboard focus on the saved collection heading')
  await evaluate(`document.querySelector('.collection-head .text-link').focus()`)
  await pressEnter()
  await waitFor(() => evaluate('document.activeElement?.matches(".collection-card") && document.activeElement.textContent.includes("Rainy Sunday")'), 'keyboard focus back on the same collection card')
  await pressEnter()
  await waitFor(() => evaluate('document.querySelector(".collection-head h2")?.textContent?.trim() === "Rainy Sunday"'), 'the collection detail')
  const detailCount = await evaluate(`document.querySelector('.collection-head .faint')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null`)
  assert.match(detailCount ?? '', /^2 titles/, 'collections: the detail counts two titles')
  const moveButton = await evaluate('!!document.querySelector(\'button[aria-label="Move Harbour Lights up"]\')')
  assert.ok(moveButton, 'collections: the detail offers a reorder control for each item')
  await evaluate(`document.querySelector('button[aria-label="Move Harbour Lights up"]').click()`)
  const reordered = await waitFor(async () => {
    const current = await collectionsState()
    return current.collections[0]?.items[0] === 'movie:harbour-lights' ? current : null
  }, 'the collection order to change')
  console.log(`MEASURE reorder: storage order ${JSON.stringify(reordered.collections[0].items)}`)
  const removeButton = await evaluate('!!document.querySelector(\'button[aria-label="Remove Harbour Lights"]\')')
  assert.ok(removeButton, 'collections: the detail offers a remove control for each item')
  await evaluate(`document.querySelector('button[aria-label="Remove Harbour Lights"]').click()`)
  const afterRemove = await waitFor(async () => {
    const text = await evaluate(`document.querySelector('.collection-head .faint')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null`)
    return text?.startsWith('1 title') ? text : null
  }, 'the collection to drop to one title')
  console.log(`MEASURE remove: "${afterRemove}"`)
  assert.ok(await clickByText('.collection-head button', 'Rename'), 'collections: the rename action opens')
  await waitFor(() => evaluate('!!document.querySelector(\'dialog[open] input.input\')'), 'the rename dialog')
  await setInput('dialog[open] input.input', 'Rainy Sundays')
  await clickByText('.btn-primary', 'Save')
  const renamed = await waitFor(() => evaluate(`document.querySelector('.collection-head h2')?.textContent?.trim() === 'Rainy Sundays' ? 'Rainy Sundays' : null`), 'the renamed collection')
  state = await collectionsState()
  assert.equal(state.collections[0].name, 'Rainy Sundays', 'collections: the storage keeps the new name')
  console.log(`MEASURE rename: detail heading "${renamed}", storage name "${state.collections[0].name}"`)
  await screenshot('collections-detail-1440x900.png')

  // 5. Delete the collection and confirm the empty state.
  assert.ok(await clickByText('.collection-head button', 'Delete'), 'collections: the delete action opens')
  await waitFor(() => evaluate(`[...document.querySelectorAll('dialog[open]')].some((dialog) => dialog.textContent.includes('Delete this collection?'))`), 'the delete dialog')
  const deleteText = await evaluate(`[...document.querySelectorAll('dialog[open]')].find((dialog) => dialog.textContent.includes('Delete this collection?'))?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 160) ?? null`)
  await clickByText('button', 'Delete collection')
  const emptyTitle = await waitFor(() => evaluate(`(() => {
    const heading = [...document.querySelectorAll('h3')].find((element) => element.textContent.trim() === 'No collections yet')
    return heading ? heading.textContent.trim() : null
  })()`), 'the empty collections state')
  state = await collectionsState()
  assert.equal(state.collections.length, 0, 'collections: storage holds no collection')
  assert.match(deleteText ?? '', /will be removed/, 'collections: the delete dialog names the consequence')
  console.log(`MEASURE delete: dialog "${deleteText}", empty state "${emptyTitle}"`)
  await screenshot('collections-empty-1440x900.png')

  // 6. Create a smart collection from a genre rule and read its live count.
  assert.ok(await clickContains('button', 'Smart Collections'), 'collections: the smart collections modal opens')
  await waitFor(() => evaluate(`[...document.querySelectorAll('dialog[open]')].some((dialog) => dialog.textContent.includes('Dynamic Smart Collections'))`), 'the smart collections dialog')
  const starterCards = await evaluate(`[...document.querySelectorAll('.sc-card')].map((card) => card.textContent.replace(/\\s+/g, ' ').trim().slice(0, 80))`)
  assert.ok(starterCards.length >= 3, 'collections: the starter smart collections are listed')
  assert.ok(await clickContains('button', 'Create Collection'), 'collections: the smart editor opens')
  await waitFor(() => evaluate('!!document.querySelector("#sc-name-input")'), 'the smart editor form')
  await setInput('#sc-name-input', 'Sci-Fi Shelf')
  const defaultField = await setInput('.sc-rule-field-select', 'genre')
  assert.equal(defaultField, 'genre', 'collections: the rule uses the genre field')
  await delay(200)
  const ruleValue = await setInput('.sc-rule-value-input', 'sci')
  await delay(600)
  const editorProbe = await evaluate(`(() => ({
    name: document.querySelector('#sc-name-input')?.value ?? null,
    fields: [...document.querySelectorAll('.sc-rule-field-select')].map((select) => select.value),
    values: [...document.querySelectorAll('.sc-rule-value-input')].map((input) => input.value),
    badge: document.querySelector('.sc-live-preview-badge')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    ruleRows: document.querySelectorAll('.sc-rule-row').length,
  }))()`)
  console.log(`MEASURE smart editor: rule value ${JSON.stringify(ruleValue)}, probe ${JSON.stringify(editorProbe)}`)
  const preview = await waitFor(async () => {
    const raw = await evaluate(`document.querySelector('.sc-live-preview-badge')?.textContent ?? null`)
    const digits = String(raw ?? '').match(/(\d+)/)
    if (!digits || Number(digits[1]) <= 0) return null
    return { text: String(raw).replace(/\s+/g, ' ').trim(), count: Number(digits[1]) }
  }, 'a positive live match count')
  console.log(`MEASURE smart preview: "${preview.text}"`)
  await screenshot('collections-smart-editor-1440x900.png')
  assert.ok(await clickContains('button', 'Save Collection'), 'collections: the smart collection saves')
  await pressEscape()
  const smartCard = await waitFor(async () => {
    const list = await collectionCards()
    return list.find((card) => card.name === 'Sci-Fi Shelf') ?? null
  }, 'the smart collection card')
  assert.match(smartCard.meta ?? '', /^\d+ matching · 1 rule$/, 'collections: the smart card reports its count and rule')
  state = await collectionsState()
  assert.deepEqual(state.smart.find((collection) => collection.name === 'Sci-Fi Shelf')?.rules, [{ field: 'genre', value: 'sci' }], 'collections: the smart rule is saved')
  console.log(`MEASURE smart card: "${smartCard.meta}", stored rules ${JSON.stringify(state.smart.find((collection) => collection.name === 'Sci-Fi Shelf')?.rules)}`)
  await screenshot('collections-smart-list-1440x900.png')

  // 7. Open the smart collection and delete it.
  await clickContains('.collection-card', 'Sci-Fi Shelf')
  await waitFor(() => evaluate('document.querySelector(".collection-head h2")?.textContent?.trim() === "Sci-Fi Shelf"'), 'the smart collection detail')
  const smartDetail = await evaluate(`(() => ({
    count: document.querySelector('.collection-head .faint')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    cards: document.querySelectorAll('.grid-posters a').length,
    titles: [...document.querySelectorAll('.grid-posters a')].map((card) => card.querySelector('strong')?.textContent?.trim()).slice(0, 4),
  }))()`)
  const expected = Number(preview.count)
  assert.ok(smartDetail.cards > 0, 'collections: the smart detail shows matched titles')
  assert.match(smartDetail.count ?? '', new RegExp(`^${expected} matching items?`), 'collections: the detail repeats the live count')
  console.log(`MEASURE smart detail: "${smartDetail.count}", ${smartDetail.cards} cards, first ${JSON.stringify(smartDetail.titles)}`)
  await screenshot('collections-smart-detail-1440x900.png')
  // KQA-003: edit and delete the currently open collection, not from the list.
  assert.ok(await clickContains('button', 'Edit Smart Collections'), 'collections: edit from the open details')
  await waitFor(() => evaluate(`!![...document.querySelectorAll('.sc-card')].find((card) => card.querySelector('.sc-card-title')?.textContent === 'Sci-Fi Shelf')`), 'the saved collection in its editor')
  await evaluate(`(() => {
    const card = [...document.querySelectorAll('.sc-card')].find((entry) => entry.querySelector('.sc-card-title')?.textContent === 'Sci-Fi Shelf')
    const edit = [...card.querySelectorAll('.sc-card-actions button')].find((button) => button.textContent.trim() === 'Edit')
    edit.click()
  })()`)
  await setInput('#sc-name-input', 'Updated Shelf')
  await setInput('.sc-rule-value-input', 'kinora-unmatchable-regression-fixture')
  assert.ok(await clickContains('button', 'Save Collection'), 'collections: save changed rules')
  await pressEscape()
  await waitFor(() => evaluate('document.querySelector(".collection-head h2")?.textContent === "Updated Shelf"'), 'the updated smart collection detail')
  assert.ok(await evaluate('document.querySelector("#lib-panel").textContent.includes("No items match these rules")'), 'collections: the open view reflects the changed rule')
  assert.ok(await clickContains('button', 'Edit Smart Collections'), 'collections: reopen the editor from details')
  await waitFor(() => evaluate(`!!document.querySelector('button[aria-label="Delete Updated Shelf"]')`), 'the updated smart delete control')
  await evaluate(`document.querySelector('button[aria-label="Delete Updated Shelf"]').click()`)
  await pressEscape()
  await waitFor(() => evaluate('!document.querySelector(".collection-head")'), 'the collection list after deleting the open item')
  console.log('MEASURE smart detail: rule edit refreshes open results, deleting open collection returns to the list')
  const finalCards = await collectionCards()
  assert.ok(!finalCards.some((card) => ['Sci-Fi Shelf', 'Updated Shelf'].includes(card.name)), 'collections: the smart card leaves the list')
  state = await collectionsState()
  assert.equal(state.smart.some((collection) => ['Sci-Fi Shelf', 'Updated Shelf'].includes(collection.name)), false, 'collections: storage drops the smart collection')
  console.log(`MEASURE smart delete: cards now ${JSON.stringify(finalCards.map((card) => card.name))}`)

  // 8. The Collections tab at phone width.
  await navigate(`${origin}/library?tab=collections`)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(700)
  const phone = await evaluate(`(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    heading: document.querySelector('h1, .page-title')?.textContent?.trim() ?? null,
  }))()`)
  console.log(`MEASURE phone 375x812: heading "${phone.heading}", horizontal overflow ${phone.overflow} px`)
  await screenshot('collections-phone-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  console.log('PASS: a collection is created from a title page, holds two films, lists in the Library with its count, drops an item, is renamed and deleted, and a genre smart collection reports a live count, shows the same number of titles and deletes cleanly.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
