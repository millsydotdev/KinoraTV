#!/usr/bin/env node
// Chromium regression for ordinary Settings backups, or opt-in browser encrypted selection (not native).
import assert from 'node:assert/strict'
import { access, mkdir, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const browserModules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const executablePath = process.env.KINORA_CHROMIUM
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR) : null
const port = Number(process.env.KINORA_E2E_PORT ?? 0)
const encryptedSelection = process.env.KINORA_172_VAULT
assert.ok(!encryptedSelection || ['baseline','verify'].includes(encryptedSelection))
const revision = encryptedSelection ? execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim() : null
if (encryptedSelection) assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)

assert.ok(Number.isInteger(port) && port >= 0 && port <= 65_535, 'Use a valid loopback port')
await access(path.join(root, 'dist/index.html')).catch(() => { throw new Error('Run npm run build first') })
if (evidenceDir) await mkdir(evidenceDir, { recursive: true })

// Dist is treated as the shipping SPA. No dev server, proxy, or external test service.
const { chromium } = await import(pathToFileURL(path.join(browserModules, 'playwright-core/index.mjs')).href)
const browserRequire = createRequire(path.join(browserModules, '..', 'package.json'))
const packedChromium = executablePath ? null : browserRequire('@sparticuz/chromium')
const bundledChromium = packedChromium?.default ?? packedChromium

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

// Create the fixture using Kinora's actual sealed export, not a hardcoded container
// or browser cryptography stub. Both generated endpoints are reserved fake addresses.
async function exerciseEncryptedSelection(browser, origin, width, height, touch) {
  const ctx = await browser.newContext({viewport:{width,height},hasTouch:touch,acceptDownloads:true,serviceWorkers:'block',reducedMotion:'reduce'})
  try {
    const errors=[], attemptedFixtureRequests=[]
    await ctx.route('**/*', route => {
      const url=new URL(route.request().url())
      if(url.origin===origin||url.protocol==='blob:'||url.protocol==='data:') return route.continue()
      if(url.hostname.endsWith('.invalid')) attemptedFixtureRequests.push(url.hostname)
      return route.abort()
    })
    const fallbackKey='kinora.xtream_fallback.v1'
    const mirror=server=>({version:1,accounts:{fixture:{sourceId:'fixture',primaryServer:server,activeServerUrl:server,mirrors:[],autoFailoverEnabled:true,failoverTimeoutMs:6000}}})
    const outgoing=mirror('https://authored-backup-source.invalid')
    const receiving=mirror('https://authored-device-source.invalid')
    const passphrase='disposable browser selective restore fixture'
    await ctx.addInitScript(({fallbackKey,outgoing,keys})=>{
      if(sessionStorage.getItem('kinora.172-vault-seeded'))return
      sessionStorage.setItem('kinora.172-vault-seeded','1')
      localStorage.setItem(fallbackKey,JSON.stringify(outgoing))
      localStorage.setItem(keys.prefs,JSON.stringify({theme:'slate',keepHistory:false,refreshSchedule:'manual'}))
      localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
      localStorage.setItem('kinora.version.v1','0.6.2')
      localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
    },{fallbackKey,outgoing,keys})
    const page=await ctx.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror',error=>errors.push(error.message))
    const activate=locator=>touch?locator.tap():locator.click()
    const read=()=>page.evaluate(({fallbackKey,keys})=>({
      fallback:localStorage.getItem(fallbackKey),
      prefs:JSON.parse(localStorage.getItem(keys.prefs)??'{}'),
      setup:localStorage.getItem('kinora.onboarding.v2'),
    }),{fallbackKey,keys})
    await page.goto(origin+'/settings/data')
    await activate(page.getByRole('button',{name:'Export Encrypted',exact:true}))
    const exportDialog=page.getByRole('dialog',{name:'Create Encrypted Backup (.kinorabackup)',exact:true})
    await exportDialog.locator('#enc-pass').fill(passphrase)
    await exportDialog.locator('#enc-pass-confirm').fill(passphrase)
    const [download]=await Promise.all([page.waitForEvent('download'),activate(exportDialog.getByRole('button',{name:'Export Vault File',exact:true}))])
    assert.match(download.suggestedFilename(),/\.kinorabackup$/)
    const chunks=[]
    for await(const chunk of await download.createReadStream())chunks.push(chunk)
    const bytes=Buffer.concat(chunks)
    assert.ok(bytes.length>64)
    assert.equal(bytes.subarray(0,16).toString(),'KINORA_BACKUP_V1')
    assert.ok(!bytes.includes(Buffer.from('authored-backup-source.invalid')))
    await exportDialog.waitFor({state:'hidden'})
    await page.evaluate(({fallbackKey,receiving,keys})=>{
      localStorage.setItem(fallbackKey,JSON.stringify(receiving,null,1))
      const next=JSON.parse(localStorage.getItem(keys.prefs))
      localStorage.setItem(keys.prefs,JSON.stringify({...next,keepHistory:true}))
    },{fallbackKey,receiving,keys})
    await page.reload()
    const before=await read()
    assert.equal(before.prefs.keepHistory,true)
    assert.deepEqual(JSON.parse(before.fallback),receiving)
    const restoreDialog=page.getByRole('dialog',{name:'Restore Encrypted Backup (.kinorabackup)',exact:true})
    const inspected=async()=>{
      await activate(page.getByRole('button',{name:'Restore Encrypted',exact:true}))
      const [picker]=await Promise.all([page.waitForEvent('filechooser'),activate(restoreDialog.getByRole('button',{name:/^Browse for /}))])
      await picker.setFiles({name:'authored-172.kinorabackup',mimeType:'application/octet-stream',buffer:bytes})
      await restoreDialog.getByLabel('Decryption Passphrase',{exact:true}).fill(passphrase)
      await activate(restoreDialog.getByRole('button',{name:'Inspect Backup & Continue',exact:true}))
      await restoreDialog.getByText('Step 2 of 2: Pre-Flight Review & Migration',{exact:true}).waitFor()
    }
    await inspected()
    const choice=restoreDialog.getByRole('checkbox',{name:/^Preferences, Themes/})
    const others=restoreDialog.getByRole('checkbox')
    for(const option of await others.all()){
      if(await option.evaluate(el=>el.closest('label').textContent.trim().startsWith('Preferences, Themes'))) continue
      if(await option.isChecked()) await activate(option.locator('..'))
    }
    if (encryptedSelection !== 'baseline') {
      assert.equal(await choice.isChecked(),false)
      assert.equal(await restoreDialog.getByRole('button',{name:'Apply Restoration & Migrate',exact:true}).isDisabled(),true)
      await activate(choice)
    }
    assert.equal(await choice.isChecked(),true)
    assert.equal(await restoreDialog.getByRole('checkbox',{name:/^Sources, Playlists/}).isChecked(),false)
    assert.equal(await restoreDialog.locator('input:checked').count(),1)
    assert.deepEqual(await read(),before,'Inspection and selecting sections must not write')
    if(evidenceDir) await page.screenshot({path:path.join(evidenceDir,'172-preferences-only-'+width+'.png'),animations:'disabled'})
    await activate(restoreDialog.getByRole('button',{name:'Apply Restoration & Migrate',exact:true}))
    await restoreDialog.waitFor({state:'hidden'})
    await page.reload()
    const after=await read()
    assert.equal(after.prefs.keepHistory,false,'Selected preferences were actually restored')
    assert.equal(after.setup,before.setup,'Explicit Settings restore does not touch onboarding')
    if(encryptedSelection==='baseline') assert.deepEqual(JSON.parse(after.fallback),outgoing,'Baseline must reproduce the deselected source overwrite')
    else assert.equal(after.fallback,before.fallback,'Preserve receiving mirror bytes when Sources are unselected')
    assert.deepEqual(attemptedFixtureRequests,[])
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({revision,width,height,encryptedSelection,fileBytes:bytes.length,preferencesRestored:true,unselectedMirrorChanged:after.fallback!==before.fallback,setupUnchanged:true,fixtureRequests:0}))
  } finally { await ctx.close() }
}

const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port, strictPort: true, open: false } })
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address === 'object' && address.address === '127.0.0.1', 'Preview must be loopback-only')
  const origin = 'http://127.0.0.1:' + address.port
  browser = await chromium.launch({
    executablePath: executablePath ?? await bundledChromium.executablePath(),
    chromiumSandbox: true,
    headless: true,
  })
  if(encryptedSelection){
    assert.deepEqual(Buffer.from(await (await fetch(origin+'/settings/data')).arrayBuffer()),await readFile(path.join(root,'dist/index.html')))
    await exerciseEncryptedSelection(browser,origin,1440,900,false)
    await exerciseEncryptedSelection(browser,origin,390,844,true)
  } else {
    await exercise(browser, origin, 1440, 900, false)
    await exercise(browser, origin, 390, 844, true)
  }
} finally {
  try {
    await browser?.close()
  } finally {
    await server.close()
  }
}
