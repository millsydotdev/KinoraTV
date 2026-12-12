#!/usr/bin/env node
// Opt-in Chromium regression for ordinary Settings backups, not encrypted/native backup.
import assert from 'node:assert/strict'
import { access, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const browserModules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const executablePath = process.env.KINORA_CHROMIUM
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR) : null
const port = Number(process.env.KINORA_E2E_PORT ?? 0)
assert.ok(Number.isInteger(port) && port >= 0 && port <= 65_535, 'Use a valid loopback port')
await access(path.join(root, 'dist/index.html')).catch(() => { throw new Error('Run npm run build first') })
if (evidenceDir) await mkdir(evidenceDir, { recursive: true })

// Dist is treated as the shipping SPA. No dev server, proxy, or external test service.
const { chromium } = await import(pathToFileURL(path.join(browserModules, 'playwright-core/index.mjs')).href)
const bundledChromium = executablePath
  ? null
  : (await import(pathToFileURL(path.join(browserModules, '@sparticuz/chromium/build/index.js')).href)).default

const fixture = {
  owner: 'Fixture Owner',
  guest: 'Fixture Guest',
  ownerItem: 'res-epg-tvmaze-api',
  guestItem: 'res-epg-bbc-open-schedules',
  localFavourite: 'local-music-favourite:la_253',
  customItem: 'custom-res-plain-backup-fixture',
  address: 'https://private-media.invalid/audio?marker=fixture-only',
  exportedReferrer: 'https://private-header.invalid/exported',
  exportedAgent: 'Authored outgoing playback client',
  receivingReferrer: 'https://private-header.invalid/receiving',
  receivingAgent: 'Authored receiving playback client',
  receivingNote: 'Keep the note already saved on this device.',
}
const keys = {
  profiles: 'kinora.profiles.v1',
  activeProfile: 'kinora.active_profile.v1',
  personal: 'kinora.personalMediaLibrary.v1',
  prefs: 'kinora.prefs.v2',
}

function seedProfile({ fixture: f, keys: storage }) {
  if (sessionStorage.getItem('kinora.e2e.plain-backup')) return
  sessionStorage.setItem('kinora.e2e.plain-backup', '1')
  localStorage.setItem(storage.profiles, JSON.stringify([
    { id: 'default', name: f.owner, avatarColor: '#0044aa', avatarIcon: 'user', isKids: false, createdAt: 1 },
    { id: 'guest-fixture', name: f.guest, avatarColor: '#008866', avatarIcon: 'user', isKids: false, createdAt: 2 },
  ]))
  localStorage.setItem(storage.activeProfile, 'default')
  const seen = JSON.stringify({ versions: ['0.6.2'], features: [], pendingVersions: [], deferredVersions: [] })
  for (const id of ['default', 'guest-fixture']) localStorage.setItem('kinora.whats_new_seen.v2.' + id, seen)
  localStorage.setItem(storage.prefs, JSON.stringify({
    customReferrer: f.exportedReferrer,
    customUserAgent: f.exportedAgent,
    theme: 'slate',
  }))
  const privateResource = {
    id: f.customItem,
    name: 'Authored direct audio fixture',
    description: 'Disposable test data only.',
    category: 'radio',
    subcategory: 'community',
    resourceType: 'stream',
    provider: 'Fixture author',
    url: f.address,
    playbackUrl: f.address,
    discoveryUrl: f.address,
    verificationStatus: 'discovered',
    playbackType: 'audio',
    provides: 'Authored test data',
    supportedByKinora: true,
    tags: [],
  }
  localStorage.setItem(storage.personal, JSON.stringify({
    version: 1,
    lastUpdated: 1,
    items: {
      [f.ownerItem]: { resourceId: f.ownerItem, addedAt: 2, isFavourite: true, notes: f.address },
      [f.customItem]: { resourceId: f.customItem, addedAt: 3, isFavourite: true, customResource: privateResource },
      [f.localFavourite]: { resourceId: f.localFavourite, addedAt: 5, isFavourite: true },
    },
    customResources: { [f.customItem]: privateResource },
  }))
  localStorage.setItem(storage.personal + '.guest-fixture', JSON.stringify({
    version: 1,
    lastUpdated: 1,
    items: { [f.guestItem]: { resourceId: f.guestItem, addedAt: 4, isFavourite: true } },
    customResources: {},
  }))
}

async function downloadBackup(page, activate) {
  const action = page.locator('.set-row').filter({ hasText: 'Export a backup' }).getByRole('button', { name: 'Export', exact: true })
  const [download] = await Promise.all([page.waitForEvent('download'), activate(action)])
  assert.match(download.suggestedFilename(), /^kinora-backup-\d{4}-\d{2}-\d{2}\.json$/)
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  const bytes = Buffer.concat(chunks)
  const text = bytes.toString('utf8')
  const backup = JSON.parse(text)
  assert.equal(backup.app, 'Kinora')
  assert.equal(backup.version, 1)
  assert.equal(typeof backup.personalMedia, 'string')
  return { bytes, text, backup, personal: JSON.parse(backup.personalMedia) }
}

function assertSourceFree(result, items, excluded) {
  for (const value of excluded) assert.ok(!result.text.includes(value), 'A private or wrong-profile fixture value was exported')
  assert.ok(!Object.hasOwn(result.backup.prefs, 'customReferrer'))
  assert.ok(!Object.hasOwn(result.backup.prefs, 'customUserAgent'))
  assert.equal(result.personal.mode, 'saved-items-without-sources')
  assert.deepEqual(result.personal.customResources, {})
  assert.deepEqual(result.personal.items, items)
}

async function exercise(browser, origin, width, height, touch) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    acceptDownloads: true,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })

  let fixtureRequests = 0
  const pageErrors = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    if (url.hostname.endsWith('.invalid')) fixtureRequests += 1
    return route.abort()
  })
  await context.addInitScript(seedProfile, { fixture, keys })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('pageerror', error => pageErrors.push(error.message))
    const activate = locator => touch ? locator.tap() : locator.click()
    const button = name => page.getByRole('button', { name, exact: true })

    await page.goto(origin + '/setup')
    await activate(button('Set up later'))
    await page.waitForURL(origin + '/')
    await page.goto(origin + '/settings/data')

    const owner = await downloadBackup(page, activate)
    const ownerMarker = { resourceId: fixture.ownerItem, addedAt: 2, isFavourite: true }
    const localMarker = { resourceId: fixture.localFavourite, addedAt: 5, isFavourite: true }
    assertSourceFree(owner, { [fixture.ownerItem]: ownerMarker, [fixture.localFavourite]: localMarker }, [
      fixture.address, fixture.exportedReferrer, fixture.exportedAgent, fixture.customItem, fixture.guestItem,
    ])

    // Give the receiving profile distinct local settings before a real Settings file-picker restore.
    await page.evaluate(({ fixture: f, keys: storage }) => {
      const personal = JSON.parse(localStorage.getItem(storage.personal))
      personal.items[f.ownerItem] = { ...personal.items[f.ownerItem], isFavourite: false, notes: f.receivingNote }
      delete personal.items[f.localFavourite]
      localStorage.setItem(storage.personal, JSON.stringify(personal))
      const prefs = JSON.parse(localStorage.getItem(storage.prefs))
      localStorage.setItem(storage.prefs, JSON.stringify({
        ...prefs,
        customReferrer: f.receivingReferrer,
        customUserAgent: f.receivingAgent,
      }))
    }, { fixture, keys })
    await page.reload()
    const restore = page.locator('.set-row').filter({ hasText: 'Restore from backup' }).getByRole('button', { name: 'Restore', exact: true })
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), activate(restore)])
    await chooser.setFiles({ name: 'kinora-plain-backup-fixture.json', mimeType: 'application/json', buffer: owner.bytes })
    await page.getByText('Backup restored successfully.', { exact: true }).waitFor()

    await page.reload()
    const after = await page.evaluate(({ fixture: f, keys: storage }) => {
      const personal = JSON.parse(localStorage.getItem(storage.personal))
      const prefs = JSON.parse(localStorage.getItem(storage.prefs))
      return {
        favourite: personal.items[f.ownerItem],
        localFavourite: personal.items[f.localFavourite],
        playbackAddress: personal.customResources[f.customItem]?.playbackUrl,
        referrer: prefs.customReferrer,
        userAgent: prefs.customUserAgent,
      }
    }, { fixture, keys })
    assert.deepEqual(after.favourite, { ...ownerMarker, notes: fixture.receivingNote })
    assert.deepEqual(after.localFavourite, localMarker)
    assert.equal(after.playbackAddress, fixture.address)
    assert.equal(after.referrer, fixture.receivingReferrer)
    assert.equal(after.userAgent, fixture.receivingAgent)

    await activate(button('Profile: ' + fixture.owner))
    const switcher = page.getByRole('menu', { name: 'Profile Switcher' })
    await activate(switcher.getByRole('menuitem', { name: fixture.guest, exact: true }))
    await button('Profile: ' + fixture.guest).waitFor()
    const guest = await downloadBackup(page, activate)
    assertSourceFree(guest, { [fixture.guestItem]: { resourceId: fixture.guestItem, addedAt: 4, isFavourite: true } }, [
      fixture.ownerItem, fixture.localFavourite, fixture.customItem, fixture.receivingNote,
      fixture.address, fixture.exportedAgent, fixture.exportedReferrer, fixture.receivingAgent, fixture.receivingReferrer,
    ])
    assert.equal(fixtureRequests, 0, 'The app attempted to contact a fixture address')
    assert.deepEqual(pageErrors, [])
    if (evidenceDir) await page.screenshot({
      path: path.join(evidenceDir, 'settings-plain-backup-' + width + 'x' + height + '.png'),
      animations: 'disabled',
    })
    console.log('PASS ' + width + 'x' + height + ': downloaded JSON, file-picker restore, receiving settings and Guest isolation.')
  } finally {
    await context.close()
  }
}

const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port, strictPort: true, open: false } })
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address === 'object' && address.address === '127.0.0.1', 'Preview must be loopback-only')
  const origin = 'http://127.0.0.1:' + address.port
  browser = await chromium.launch({
    executablePath: executablePath ?? await bundledChromium.executablePath(),
    args: bundledChromium?.args.filter(arg => arg !== '--single-process'),
    headless: true,
  })
  await exercise(browser, origin, 1440, 900, false)
  await exercise(browser, origin, 390, 844, true)
} finally {
  try {
    await browser?.close()
  } finally {
    await server.close()
  }
}
