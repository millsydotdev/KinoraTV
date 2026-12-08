#!/usr/bin/env node
// After npm run build, run with the local browser tooling used by guided-tour.browser.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { firstCssBackgroundLayer } from './first-css-background-layer.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const modules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const browserRequire = createRequire(existsSync(modules) ? path.join(modules, '..', 'package.json') : import.meta.url)
const { chromium } = browserRequire('playwright-core')
const chromiumModule = process.env.KINORA_CHROMIUM ? undefined : browserRequire('@sparticuz/chromium')
const bin = chromiumModule?.default ?? chromiumModule
const port = Number(process.env.KINORA_E2E_PORT ?? 4191)
const origin = `http://127.0.0.1:${port}`
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR

assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Run npm run build first')
const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })
let browser
try {
  for (let attempt = 0; ; attempt += 1) {
    if (preview.exitCode !== null || attempt === 80) throw new Error('Production preview did not start')
    if (await fetch(origin).then((response) => response.ok, () => false)) break
    await delay(125)
  }
  browser = await chromium.launch({ args: bin?.args, executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath(), headless: true })
  for (const [width, height, mode] of [[320, 640, 'desktop'], [375, 812, 'desktop'], [568, 320, 'desktop'], [780, 966, 'desktop'], [834, 1112, 'desktop'], [1920, 1080, 'tv'], [3840, 2160, 'tv']]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce', serviceWorkers: 'block' })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.addInitScript((viewMode) => {
      if (!localStorage.getItem('kinora.prefs.v2')) localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode, textSize: 'large' }))
    }, mode)
    const assertWidth = async (surface) => {
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${surface} horizontal overflow at ${width}px`)
    }

    await page.goto(`${origin}/setup`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { level: 1, name: mode === 'tv' ? 'Your personal media center, your way' : 'Welcome to Kinora' }).waitFor()
    await assertWidth('Welcome')
    if (mode === 'tv' && width === 1920) {
      const actions = page.locator('.setup-tv-actions > *')
      assert.equal(await actions.count(), 5, 'TV Welcome must retain its five ordered actions')
      await actions.first().focus()
      for (let target = 1; target < 5; target += 1) {
        await page.keyboard.press('ArrowRight')
        assert.equal(await actions.nth(target).evaluate((element) => element === document.activeElement), true, `Right should focus TV action ${target + 1}`)
      }
      await page.keyboard.press('ArrowRight')
      assert.equal(await actions.nth(4).evaluate((element) => element === document.activeElement), true, 'The last TV action must be a finite navigation edge')
    }
    if (mode === 'desktop' && width === 780) {
      const previewLayout = await page.locator('.setup--welcome').evaluate((welcome) => {
        const preview = welcome.querySelector('.setup-sample-preview')
        const previewRect = preview.getBoundingClientRect()
        const overlaps = [...welcome.querySelectorAll('.setup-interest')].filter((interest) => {
          const rect = interest.getBoundingClientRect()
          return previewRect.left < rect.right && previewRect.right > rect.left &&
            previewRect.top < rect.bottom && previewRect.bottom > rect.top
        }).map((interest) => interest.dataset.interest)
        return { visible: previewRect.width > 0 && previewRect.height > 0, overlaps }
      })
      assert.equal(previewLayout.visible, true, 'Keep Sample preview available at 780px')
      assert.deepEqual(previewLayout.overlaps, [], 'Sample preview must not cover an interest choice at 780px')
      const defer = page.getByRole('button', { name: 'Set up later', exact: true })
      const preview = page.getByRole('button', { name: 'Sample preview', exact: true })
      await defer.focus()
      await page.keyboard.press('Tab')
      assert.equal(await preview.evaluate((button) => button === document.activeElement), true, 'Tab from Set up later must reach Sample preview')
      await page.keyboard.press('Shift+Tab')
      assert.equal(await defer.evaluate((button) => button === document.activeElement), true, 'Shift+Tab from Sample preview must return to Set up later')
      await page.keyboard.press('Tab')
      assert.equal(await preview.evaluate((button) => button.matches(':focus-visible')), true, 'Sample preview must show keyboard focus')
    }
    if (mode === 'tv' && width === 3840) {
      const background = await page.locator('.setup--tv').evaluate((welcome) => {
        const style = getComputedStyle(welcome, '::before')
        const imageHeight = Number.parseFloat(style.height)
        const artStart = Math.max(0, welcome.getBoundingClientRect().width - imageHeight * 1376 / 768)
        return {
          image: style.backgroundImage,
          repeat: style.backgroundRepeat.split(', ').at(-1),
          artStart,
          artStartCss: style.getPropertyValue('--setup-tv-art-start').trim(),
          baseColor: getComputedStyle(welcome).backgroundColor,
        }
      })
      assert.match(background.image, /low-orbit\.jpg/, 'Keep the approved astronaut background')
      assert.equal(background.repeat, 'no-repeat', 'One astronaut background must not tile across a 4K viewport')
      const gradient = firstCssBackgroundLayer(background.image)
      assert.match(gradient, /^linear-gradient\(90deg,/, 'The 4K horizontal fade must be the first background layer')
      const probe = await page.evaluate(({ gradientLayer, artStartCss, baseColor }) => {
        const parseColor = (value) => {
          const canvas = document.createElement('canvas')
          const context = canvas.getContext('2d')
          context.fillStyle = value
          context.fillRect(0, 0, 1, 1)
          return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
        }
        const base = parseColor(baseColor)
        const brightness = base.reduce((sum, channel) => sum + channel, 0) / 3
        const backgroundColor = brightness < 128 ? '#fff' : '#000'
        const element = document.createElement('div')
        element.id = 'setup-gradient-probe'
        element.style.cssText = 'position:fixed;z-index:2147483647;left:0;top:0;width:100vw;height:2px;box-sizing:border-box;pointer-events:none;background-repeat:no-repeat;background-size:100% 100%;background-position:left top'
        element.style.setProperty('--setup-tv-art-start', artStartCss)
        element.style.backgroundColor = backgroundColor
        element.style.backgroundImage = gradientLayer
        document.body.append(element)
        return {
          accepted: getComputedStyle(element).backgroundImage !== 'none',
          backgroundColor,
          base,
        }
      }, { gradientLayer: gradient, artStartCss: background.artStartCss, baseColor: background.baseColor })
      assert.equal(probe.accepted, true, 'The production gradient must paint in the pixel probe')
      const clipLeft = Math.floor(background.artStart) - 48
      const screenshot = await page.screenshot({ clip: { x: clipLeft, y: 0, width: 96, height: 2 } })
      const edge = await page.evaluate(async ({ imageData, clipLeft, base }) => {
        const image = new Image()
        image.src = `data:image/png;base64,${imageData}`
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const context = canvas.getContext('2d')
        context.drawImage(image, 0, 0)
        const pixels = context.getImageData(0, 0, canvas.width, 1).data
        const distance = (x) => Math.max(...base.map((channel, index) => Math.abs(pixels[x * 4 + index] - channel)))
        const baseline = Math.floor(clipLeft + 32)
        const firstChanged = Array.from({ length: canvas.width }, (_, index) => index).find((index) => distance(index) > 2)
        return { baselineDelta: distance(baseline), firstChangedX: firstChanged === undefined ? null : clipLeft + firstChanged }
      }, { imageData: screenshot.toString('base64'), clipLeft, base: probe.base })
      assert.ok(edge.baselineDelta <= 2, 'The gradient stays at its base color before the artwork edge')
      assert.ok(edge.firstChangedX !== null && Math.abs(edge.firstChangedX - background.artStart) < 12, 'The rendered gradient edge must align with the astronaut artwork edge')
      await page.locator('#setup-gradient-probe').evaluate((element) => element.remove())
    }
    const advanced = page.getByRole('button', { name: /^Advanced Setup/ })
    await advanced.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    assert.equal(await advanced.evaluate((button) => button.matches(':focus-visible') && getComputedStyle(button).outlineStyle !== 'none'), true)
    await page.keyboard.press('Enter')
    const heading = page.getByText('Spatial Configuration Studio', { exact: true })
    await heading.waitFor()
    await assertWidth('Studio')
    const typography = await page.locator('.setup-studio').evaluate((studio) => {
      const textRects = (element) => {
        const text = document.createRange()
        text.selectNodeContents(element)
        return [...text.getClientRects()]
      }
      const back = studio.querySelector('.setup-studio-footer .btn-secondary')
      const backBox = back.getBoundingClientRect()
      const backFits = textRects(back).every((text) => text.left >= backBox.left && text.right <= backBox.right)
      const labelFits = [...studio.querySelectorAll('.setup-studio-interests .setup-interest')].every((row) => {
        const labels = textRects(row.querySelector('.setup-interest-label'))
        const summaries = textRects(row.querySelector('small'))
        return labels.every((label) => summaries.every((summary) =>
          label.right <= summary.left || summary.right <= label.left ||
          label.bottom <= summary.top || summary.bottom <= label.top,
        ))
      })
      return { backFits, labelFits }
    })
    assert.deepEqual(typography, { backFits: true, labelFits: true }, 'Studio typography collides at large text')
    const leave = page.getByRole('button', { name: 'Save and leave', exact: true })
    await leave.press('Enter')
    await page.waitForURL((url) => url.pathname === '/')
    const record = await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? 'null'))
    assert.equal(record?.status, 'paused')
    assert.equal(record?.step, 'advanced')
    await page.goto(`${origin}/setup`, { waitUntil: 'domcontentloaded' })
    await heading.waitFor()
    await assertWidth('Resumed Studio')
    assert.deepEqual(errors, [], 'Unexpected browser exceptions')
    if (evidence) {
      mkdirSync(evidence, { recursive: true })
      await page.screenshot({ path: path.join(evidence, `setup-studio-${mode}-${width}.png`), animations: 'disabled' })
    }
    await page.close()
    console.log(`PASS: ${width}x${height} ${mode} Welcome and keyboard Studio pause/resume with no page overflow`)
  }
} finally {
  await browser?.close()
  preview.kill('SIGTERM')
}
