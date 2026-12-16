#!/usr/bin/env node
// After npm run build, run with the local browser tooling used by guided-tour.browser.mjs.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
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
const welcomeProbe = process.env.KINORA_191_WELCOME
const tvSamples = process.env.KINORA_168_TV_SAMPLES === '1'
assert.ok(!welcomeProbe || !tvSamples)
const welcomeText = process.env.KINORA_191_TEXT ?? 'standard'
assert.ok(!welcomeProbe || ['baseline','verify'].includes(welcomeProbe))
assert.ok(['standard','large'].includes(welcomeText))
const revision = welcomeProbe || tvSamples ? execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim() : undefined
if (welcomeProbe || tvSamples) assert.equal(revision, process.env.KINORA_E2E_EXPECTED_SHA)


assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Run npm run build first')
const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })
let browser
try {
  for (let attempt = 0; ; attempt += 1) {
    if (preview.exitCode !== null || attempt === 80) throw new Error('Production preview did not start')
    if (await fetch(origin).then((response) => response.ok, () => false)) break
    await delay(125)
  }
  browser = await chromium.launch({ args: bin?.args?.filter(arg => arg !== '--single-process'), executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath(), headless: true })
  if (welcomeProbe || tvSamples) assert.deepEqual(Buffer.from(await (await fetch(origin+'/setup')).arrayBuffer()), readFileSync(path.join(root,'dist/index.html')))
  for (const [width, height, mode] of tvSamples ? [[1920,1080,'tv'],[390,844,'tv']] : welcomeProbe ? [[1920,1080,'tv']] : [[320, 640, 'desktop'], [375, 812, 'desktop'], [568, 320, 'desktop'], [780, 966, 'desktop'], [834, 1112, 'desktop'], [1920, 1080, 'tv'], [3840, 2160, 'tv']]) {
    const touchSample = tvSamples && width === 390
    const page = await browser.newPage({ viewport: { width, height }, hasTouch:touchSample, reducedMotion: 'reduce', serviceWorkers: 'block' })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.addInitScript(({viewMode,textSize}) => {
      if (!localStorage.getItem('kinora.prefs.v2')) localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode, textSize }))
    }, {viewMode:mode,textSize:tvSamples ? 'standard' : welcomeProbe ? welcomeText : 'large'})
    const assertWidth = async (surface) => {
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${surface} horizontal overflow at ${width}px`)
    }

    await page.goto(`${origin}/setup`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { level: 1, name: mode === 'tv' ? 'Your personal media center, your way' : 'Welcome to Kinora' }).waitFor()
    await assertWidth('Welcome')
    if (tvSamples) {
      const tv=page.locator('.setup-tv-welcome')
      const chooser=page.getByRole('dialog',{name:'Explore sample content',exact:true})
      const activate=button=>touchSample?button.tap():button.press('Enter')
      const snapshot=()=>page.evaluate(()=>({
        setup:localStorage.getItem('kinora.onboarding.v2'),
        preferences:localStorage.getItem('kinora.prefs.v2'),
        sources:Object.entries(localStorage).filter(([key])=>/playlist|xmltv|media.?source|library/i.test(key)).sort(),
      }))
      const before=await snapshot()
      const artworkEntry=tv.getByRole('button',{name:'Sample preview',exact:true})
      const mainEntry=tv.getByRole('button',{name:/^Explore sample content/})
      if(touchSample) assert.equal(await artworkEntry.count(),0,'The compact layout intentionally offers one sample doorway')
      for(const entry of touchSample ? [mainEntry,mainEntry] : [artworkEntry,mainEntry]){
        await activate(entry)
        await chooser.waitFor()
        assert.equal(await chooser.evaluate(node=>node.matches(':modal')),true)
        assert.equal(new URL(page.url()).pathname,'/setup')
        assert.deepEqual(await snapshot(),before)
        await chooser.getByText('Choosing a sample sets setup aside. You can return to setup in Settings.',{exact:true}).waitFor()
        assert.deepEqual(await chooser.locator('.setup-preview-sample strong').allTextContents(),['Glasshouse','The Ninth Ward','Low Orbit'])
        if(touchSample) await activate(chooser.getByRole('button',{name:'Back to setup',exact:true}))
        else await page.keyboard.press('Escape')
        await chooser.waitFor({state:'hidden'})
        // Native dialog close updates focus before React retires its contents.
        await page.locator('dialog .setup-preview-samples').waitFor({state:'detached'})
        assert.deepEqual(await snapshot(),before)
        if(!touchSample) assert.equal(await entry.evaluate(node=>node===document.activeElement),true)
      }
      await activate(tv.getByRole('button',{name:/^Explore sample content/}))
      await chooser.waitFor()
      if(evidence) {
        mkdirSync(evidence,{recursive:true})
        await page.screenshot({path:path.join(evidence,'168-tv-'+width+'-chooser.png'),animations:'disabled'})
      }
      const choice=chooser.locator('button.setup-preview-sample').nth(1)
      assert.equal(await choice.locator('strong').textContent(),'The Ninth Ward')
      await activate(choice)
      await page.waitForURL(u=>u.pathname==='/series/ninth-ward')
      await page.getByRole('heading',{name:'The Ninth Ward',exact:true}).waitFor()
      const after=await snapshot()
      assert.equal(JSON.parse(after.setup).status,'deferred')
      assert.equal(JSON.parse(after.preferences).demoMode,true)
      assert.deepEqual(after.sources,before.sources)
      assert.equal(await page.locator('video,audio').evaluateAll(nodes=>nodes.some(n=>!n.paused)),false)
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({revision,width,height,input:touchSample?'touch':'keyboard',cancelPaths:2,selected:new URL(page.url()).pathname,setup:'deferred',sourcesUnchanged:true,mediaStarted:false}))
      await page.close()
      continue
    }
    if (mode === 'tv' && width === 1920) {
      const actions = page.locator('.setup-tv-actions > *')
      assert.equal(await actions.count(), 5, 'TV Welcome must retain its five ordered actions')

      if (welcomeProbe) {
        const proof = await page.locator('.setup--tv').evaluate(async (screen) => {
          const badge=screen.querySelector('.setup-tv-copy .setup-version')
          const brand=badge.querySelector('.setup-version-brand')
          const style=getComputedStyle(screen,'::before')
          const artUrl=style.backgroundImage.match(/url\(["']?([^"')]+)["']?\)/)?.[1]
          const art = new Image()
          art.src=artUrl
          await art.decode()
          const rgb = token => token.match(/[\d.]+/g).slice(0,3).map(Number)
          const foreground = getComputedStyle(brand).color
          const background = getComputedStyle(badge).backgroundColor
          const luminance = token => rgb(token).map(channel=>channel/255)
            .map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
            .reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0)
          const [a,b]=[luminance(foreground),luminance(background)].sort((x,y)=>y-x)
          const buttons=[...screen.querySelector('.setup-tv-actions').children]
          return {
            art: new URL(artUrl,location.href).pathname, image:[art.naturalWidth,art.naturalHeight],
            foreground,background, contrast:(a+.05)/(b+.05), brandSize:parseFloat(getComputedStyle(brand).fontSize),
            scrollAtStart:window.scrollY, pageHeight:document.documentElement.scrollHeight,
            actions:buttons.map(el=>{
              const {x,y,width,height}=el.getBoundingClientRect()
              return {label:el.querySelector('strong').textContent,x,y,width,height,
                hit:el.contains(document.elementFromPoint(x+width/2,y+height/2))}
            }),
          }
        })
        if (evidence) {
          mkdirSync(evidence,{recursive:true})
          await page.screenshot({path:path.join(evidence,'191-tv1080-'+welcomeText+'-'+welcomeProbe+'.png'),animations:'disabled'})
        }
        console.log(JSON.stringify({revision,welcomeProbe,welcomeText,proof}))
        assert.equal(proof.art,'/onboarding/low-orbit.jpg')
        assert.ok(proof.image.every(px=>px>500))
        assert.deepEqual(proof.actions.map(a=>a.label),['Easy Setup','Advanced Setup','Restore a backup','Explore sample content','Set up later'])
        assert.equal(proof.scrollAtStart,0)
        if (welcomeText==='standard') assert.ok(proof.actions.every(a=>a.hit && a.x>=0 && a.y>=0 && a.x+a.width<=1920 && a.y+a.height<=1080 && a.height>=44),'All normal-size actions must be usable initially without scrolling')
        assert.ok(proof.brandSize<24)
        if (welcomeProbe==='baseline') assert.ok(proof.contrast<4.5,'Expected readable-ink defect was not reproduced')
        else assert.ok(proof.contrast>=4.5,'Brand badge must meet normal text contrast')
      }
      const [firstAction, secondAction] = await actions.evaluateAll(elements => elements.slice(0, 2).map(el => {
        const { x, y } = el.getBoundingClientRect()
        return { x, y }
      }))
      const vertical = Math.abs(secondAction.y-firstAction.y)>Math.abs(secondAction.x-firstAction.x)
      const nextKey = vertical ? 'ArrowDown' : 'ArrowRight'
      const previousKey = vertical ? 'ArrowUp' : 'ArrowLeft'
      await actions.first().focus()
      for (let target = 1; target < 5; target += 1) {
        await page.keyboard.press(nextKey)
        assert.equal(await actions.nth(target).evaluate((element) => element === document.activeElement), true, `${nextKey} should focus TV action ${target + 1}`)
      }

      if (welcomeProbe) {
        assert.equal(await actions.nth(4).evaluate(el=>el.matches(':focus-visible')),true)
        await page.keyboard.press(previousKey)
        assert.equal(await actions.nth(3).evaluate(el=>el===document.activeElement&&el.matches(':focus-visible')),true)
        console.log(JSON.stringify({revision,welcomeProbe,welcomeText,actualActionDirection:nextKey,allFiveReached:true,reverseFocus:true}))
        assert.deepEqual(errors,[])
        await page.close()
        continue
      }
    }
    if (mode === 'desktop' && width === 780) {
      const welcome = page.locator('.setup--welcome')
      assert.equal(await welcome.locator('.setup-sample-preview').count(), 0, 'The artwork must not repeat the deliberate sample action')
      const restore = welcome.getByRole('link', { name: 'Restore a backup', exact: true })
      const explore = welcome.getByRole('button', { name: 'Explore sample content', exact: true })
      const defer = welcome.getByRole('button', { name: 'Set up later', exact: true })
      const placement = await explore.evaluate((button) => {
        const sampleRect = button.getBoundingClientRect()
        const overlaps = [...button.closest('.setup--welcome').querySelectorAll('.setup-interest')].some((item) => {
          const rect = item.getBoundingClientRect()
          return sampleRect.left < rect.right && sampleRect.right > rect.left &&
            sampleRect.top < rect.bottom && sampleRect.bottom > rect.top
        })
        return { visible: sampleRect.width > 0 && sampleRect.height > 0, overlaps }
      })
      assert.deepEqual(placement, { visible: true, overlaps: false }, 'The deliberate sample action must be reachable and must not cover an interest')
      await restore.focus()
      await page.keyboard.press('Tab')
      assert.equal(await explore.evaluate((element) => element === document.activeElement && element.matches(':focus-visible')), true, 'Explore sample content must receive visible keyboard focus')
      await page.keyboard.press('Tab')
      assert.equal(await defer.evaluate((element) => element === document.activeElement), true, 'Tab from Explore sample content must reach Set up later')
      await page.keyboard.press('Shift+Tab')
      assert.equal(await explore.evaluate((element) => element === document.activeElement), true, 'Shift+Tab must return to the deliberate sample action')
      const saved = () => page.evaluate(() => [localStorage.getItem('kinora.onboarding.v2'), localStorage.getItem('kinora.prefs.v2')])
      const snapshot = await saved()
      await page.keyboard.press('Enter')
      const chooser = page.getByRole('dialog', { name: 'Explore sample content', exact: true })
      await chooser.waitFor()
      assert.deepEqual(await chooser.locator('.setup-preview-sample strong').allTextContents(), ['Glasshouse', 'The Ninth Ward', 'Low Orbit'])
      assert.equal(await chooser.evaluate((dialog) => dialog.contains(document.activeElement)), true, 'Opening the sample chooser must focus inside it')
      await page.keyboard.press('Escape')
      await chooser.waitFor({ state: 'hidden' })
      assert.equal(await explore.evaluate((element) => element === document.activeElement), true, 'Escape must return focus to the sample doorway')
      assert.deepEqual(await saved(), snapshot, 'Opening and dismissing the chooser must not save anything')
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
        const baseline = 32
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
