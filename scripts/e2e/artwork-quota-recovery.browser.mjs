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
const sibling = {...movie,contentId:'series:authored-sibling',title:'Independent Sibling',artworkType:'series-poster',id:'authored-sibling'}
const padding='kinora-e2e-artwork-quota-pad'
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
      await context.addInitScript(({ origin, version, key, movie, sibling }) => {
        if (location.origin !== origin) return
        if (!localStorage.getItem('kinora-e2e-artwork-file-race-seeded')) {
          localStorage.setItem('kinora-e2e-artwork-file-race-seeded', '1')
          localStorage.setItem('kinora.version.v1', version)
          localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
            version: 2, status: 'completed', path: 'easy', step: 'done', interests: [], completedSteps: [],
            unresolvedRequirements: [], pendingOperations: [], startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
          }))
          localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({ versions: [version], features: [], pendingVersions: [], deferredVersions: [] }))
          localStorage.setItem(key, JSON.stringify({ [movie.contentId]: movie, [sibling.contentId]: sibling }))
        }
      }, { origin, version, key, movie, sibling })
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
          const pixels=ctx.getImageData(0,0,width,height)
          let seed=17701
          for(let i=0;i<pixels.data.length;i+=4) {
            seed=(Math.imul(seed,1664525)+1013904223)>>>0
            pixels.data[i]=seed>>>24;pixels.data[i+1]=seed>>>16;pixels.data[i+2]=seed>>>8;pixels.data[i+3]=255
          }
          ctx.putImageData(pixels,0,0)
          return canvas.toDataURL('image/png')
        }, { width, height, color })
        await chooser.setFiles({ name, mimeType: 'image/png', buffer: Buffer.from(data.split(',')[1], 'base64') })
        return data
      }
      await act(card.getByRole('button', { name: 'Replace', exact: true }))
      await dialog.getByText('original.png', { exact: true }).waitFor()
      const newer=await pick('quota-retry.png',80,120,'#204abf')
      assert(newer.length>3000)
      const previewImage=dialog.getByRole('img',{name:'Preview',exact:true})
      const save=dialog.getByRole('button',{name:'Save Replacement',exact:true})
      await dialog.getByText('quota-retry.png',{exact:true}).waitFor()
      await previewImage.evaluate(img=>img.decode())
      const raw=()=>page.evaluate(k=>localStorage.getItem(k),key)
      const before=await raw()
      const ceiling=await page.evaluate(pad=>{
        let lo=0,hi=8*1024*1024
        const set=(n)=>localStorage.setItem(pad,'z'.repeat(n))
        try {set(hi);throw Error('quota not found')} catch(e){if(e.name!=='QuotaExceededError')throw e}
        while(lo+1<hi){const n=(lo+hi)>>1;try{set(n);lo=n}catch(e){if(e.name!=='QuotaExceededError')throw e;hi=n}}
        set(lo);try{set(lo+1);throw Error('quota not reached')}catch(e){if(e.name!=='QuotaExceededError')throw e}
        set(lo-512)
        return lo
      },padding)
      assert(ceiling>10000)
      try {
        await act(save)
        await dialog.getByRole('alert').getByText(/Storage is full/).waitFor()
        await dialog.getByText('quota-retry.png',{exact:true}).waitFor()
        assert.equal(await previewImage.getAttribute('src'),newer)
        assert.equal(await raw(),before)
      } finally {await page.evaluate(k=>localStorage.removeItem(k),padding)}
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
      assert.equal(saved.fileName, 'quota-retry.png')
      assert.deepEqual([saved.width, saved.height], [80, 120])
      const dimensions = await card.getByRole('img', { name: movie.title, exact: true }).evaluate(async img => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight]
      })
      assert.deepEqual(dimensions, [80, 120])
      assert.deepEqual(JSON.parse(await raw())[sibling.contentId],sibling)
      await act(card.getByRole('button', { name: 'Replace', exact: true }))
      await dialog.getByText('quota-retry.png', { exact: true }).waitFor()
      assert.equal(await previewImage.getAttribute('src'), newer)
      console.log(JSON.stringify({ width, input: width === 390 ? 'touch' : 'keyboard', fixture:'native browser quota', ceiling, refusalUnchanged:true, retryWithoutRepick:true, siblingUnchanged:true, saved:saved.fileName, dimensions, reopened:true }))
    } finally { await context.close(); await browser.close(); browser = undefined }
  }
} finally {
  try { await browser?.close() } finally { await server.close() }
}
