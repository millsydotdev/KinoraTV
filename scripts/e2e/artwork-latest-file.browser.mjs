#!/usr/bin/env node
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root, 'dist/index.html')).catch(() => { throw new Error('Run npm run build first') })
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const require = createRequire(path.join(tools, 'kinora-artwork-browser.cjs'))
const packed = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const bundle = packed?.default ?? packed
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version
const key = 'kinora.custom_artwork.v1'
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const movie = { contentId: 'movie:authored-cover-race', title: 'Authored Cover Race', artworkType: 'movie-poster', id: 'authored-race', aspectRatio: '2:3', dataUrl: png, fileName: 'original.png', fileSize: Buffer.from(png.split(',')[1], 'base64').length, width: 1, height: 1, mimeType: 'image/png', assignedAt: 1, updatedAt: 2 }
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false } })
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  for (const width of [1440, 390]) {
    browser = await chromium.launch({ executablePath: process.env.KINORA_CHROMIUM ?? await bundle.executablePath(), args: bundle?.args, headless: true })
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390, reducedMotion: 'reduce', serviceWorkers: 'block' })
    try {
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      await context.addInitScript(({ origin, version, key, movie }) => {
        if (location.origin !== origin) return
        if (!localStorage.getItem('kinora-e2e-artwork-file-race-seeded')) {
          localStorage.setItem('kinora-e2e-artwork-file-race-seeded', '1')
          localStorage.setItem('kinora.version.v1', version)
          localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
            version: 2, status: 'completed', path: 'easy', step: 'done', interests: [], completedSteps: [],
            unresolvedRequirements: [], pendingOperations: [], startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
          }))
          localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({ versions: [version], features: [], pendingVersions: [], deferredVersions: [] }))
          localStorage.setItem(key, JSON.stringify({ [movie.contentId]: movie }))
        }
        // Fixture defers only A's real FileReader load notification. The file bytes,
        // Image decode and validity, app handlers, persistence and reload are real.
        const fixture = window.__artworkFileRace = {}
        const read = FileReader.prototype.readAsDataURL
        FileReader.prototype.readAsDataURL = function(file) {
          if (file.name === 'older-A.png') {
            const onload = this.onload
            this.onload = event => {
              fixture.olderData = this.result
              fixture.release = () => { delete fixture.release; onload.call(this, event) }
            }
          }
          return read.call(this, file)
        }
        const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
        Object.defineProperty(HTMLImageElement.prototype, 'src', {
          ...source,
          set(value) {
            if (value === fixture.olderData) this.addEventListener('load', () => {
              requestAnimationFrame(() => requestAnimationFrame(() => { fixture.decodedOlder = this.naturalWidth }))
            }, { once: true })
            source.set.call(this, value)
          },
        })
      }, { origin, version, key, movie })
      const page = await context.newPage()
      await page.goto(origin + '/artwork')
      const card = page.locator('.artwork-card').filter({ has: page.getByRole('heading', { name: movie.title, exact: true }) })
      const dialog = page.getByRole('dialog', { name: 'Replace Artwork for ' + movie.title })
      const act = button => width === 390 ? button.tap() : button.press('Enter')
      async function pick(name, width, height, color) {
        const chooserPromise = page.waitForEvent('filechooser')
        await act(dialog.getByRole('button', { name: /^(Change Image|Select image file or drag and drop)$/ }))
        const chooser = await chooserPromise
        const data = await page.evaluate(({ width, height, color }) => {
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          const ctx = canvas.getContext('2d')
          ctx.fillStyle = color
          ctx.fillRect(0, 0, width, height)
          return canvas.toDataURL('image/png')
        }, { width, height, color })
        await chooser.setFiles({ name, mimeType: 'image/png', buffer: Buffer.from(data.split(',')[1], 'base64') })
        return data
      }
      await act(card.getByRole('button', { name: 'Replace', exact: true }))
      await dialog.getByText('original.png', { exact: true }).waitFor()
      await pick('older-A.png', 160, 90, '#b22635')
      await page.waitForFunction(() => typeof window.__artworkFileRace.release === 'function')
      const newer = await pick('newer-B.png', 80, 120, '#204abf')
      const name = dialog.locator('.artwork-preview-name')
      const previewImage = dialog.getByRole('img', { name: 'Preview', exact: true })
      const save = dialog.getByRole('button', { name: 'Save Replacement' })
      await name.filter({ hasText: 'newer-B.png' }).waitFor()
      assert.equal(await previewImage.getAttribute('src'), newer)
      await page.evaluate(() => window.__artworkFileRace.release())
      await page.waitForFunction(() => window.__artworkFileRace.decodedOlder === 160)
      assert.equal(await name.textContent(), 'newer-B.png', 'late older decode must not replace the latest picked image')
      const before = await page.evaluate(({key,id}) => JSON.parse(localStorage.getItem(key))[id], {key,id:movie.contentId})
      const rejected = page.waitForEvent('filechooser')
      await act(dialog.getByRole('button', {name:'Change Image'}))
      await (await rejected).setFiles({name:'oversize.png',mimeType:'image/png',buffer:Buffer.alloc(5*1024*1024+1024)})
      await dialog.getByText(/Maximum allowed size is 5.0 MB/).waitFor()
      const after = await page.evaluate(({key,id}) => JSON.parse(localStorage.getItem(key))[id], {key,id:movie.contentId})
      assert.deepEqual(after,before)
      const red = process.env.KINORA_232_EXPECT_OLD === '1'
      if (red) {
        assert.ok(await save.isEnabled())
        assert.equal(await previewImage.getAttribute('src'), newer)
      } else {
        assert.ok(await save.isDisabled())
        assert.equal(await previewImage.count(),0)
        assert.equal(await pick('newer-B.png', 80, 120, '#204abf'),newer)
        await name.filter({hasText:'newer-B.png'}).waitFor()
        assert.ok(await save.isEnabled())
      }
      await act(save)
      await dialog.waitFor({ state: 'detached' })
      await page.reload()
      await card.waitFor()
      const saved = await page.evaluate(({ key, id }) => JSON.parse(localStorage.getItem(key))[id], { key, id: movie.contentId })
      assert.equal(saved.dataUrl, newer)
      assert.equal(saved.artworkType, movie.artworkType)
      assert.equal(saved.contentId, movie.contentId)
      assert.equal(saved.title, movie.title)
      assert.equal(saved.id, movie.id)
      assert.equal(saved.assignedAt, movie.assignedAt)
      assert.equal(saved.fileName, 'newer-B.png')
      assert.deepEqual([saved.width, saved.height], [80, 120])
      const dimensions = await card.getByRole('img', { name: movie.title, exact: true }).evaluate(async img => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight]
      })
      assert.deepEqual(dimensions, [80, 120])
      await act(card.getByRole('button', { name: 'Replace', exact: true }))
      await dialog.getByText('newer-B.png', { exact: true }).waitFor()
      assert.equal(await previewImage.getAttribute('src'), newer)
      console.log(JSON.stringify({ width, input: width === 390 ? 'touch' : 'keyboard', fixture: 'real PNG FileReader A load callback deferred', saved: saved.fileName, dimensions, decodedOlder: 160, reopened: true, rejectedOversize:true, staleSaveOnOld:red }))
    } finally { await context.close(); await browser.close(); browser = undefined }
  }
} finally {
  try { await browser?.close() } finally { await server.close() }
}
