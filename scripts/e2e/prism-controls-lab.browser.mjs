import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

const origin = new URL(process.env.KINORA_E2E_ORIGIN)
assert.match(origin.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const require = createRequire(path.join(path.resolve(process.env.KINORA_BROWSER_TOOLS), 'package.json'))
const { chromium } = require('playwright-core')
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR
if (evidence) await mkdir(evidence, { recursive: true })
const runtime = require('@sparticuz/chromium')
const browser = await chromium.launch({
  executablePath: process.env.KINORA_CHROMIUM ?? await runtime.executablePath(),
  args: runtime.args.filter(arg => arg !== '--single-process'),
})
try {
  for (const width of [1440, 390]) {
    const touch = width === 390
    const context = await browser.newContext({ viewport: { width, height: touch ? 844 : 900 }, hasTouch: touch, reducedMotion: 'reduce', serviceWorkers: 'block' })
    await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort())
    const page = await context.newPage()
    const consoleErrors=[]
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('pageerror', error => consoleErrors.push(error.message))
    await page.goto(new URL('/prism-controls-lab.html', origin).href)
    assert.ok(await page.evaluate(async () => {
      await document.fonts.ready
      const faces = await document.fonts.load('400 16px "Hanken Grotesk Variable"')
      const headings = await document.fonts.load('600 24px "Outfit Variable"')
      return faces.some(face => face.status === 'loaded') && headings.some(face => face.status === 'loaded')
    }))
    const toggle = page.getByRole('switch', { name: 'Subtitles' })
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    if (touch) await toggle.tap()
    else {
      await toggle.focus()
      assert.equal(await toggle.evaluate(element => element.matches(':focus-visible') && getComputedStyle(element).outlineStyle === 'solid'), true)
      await page.keyboard.press('Space')
      assert.equal(await toggle.evaluate(element => document.activeElement === element), true)
    }
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    const play = page.getByRole('button', { name: 'Play', exact: true })
    const playMark = play.locator('svg.kp-lab-playback-play')
    assert.equal(await playMark.getAttribute('fill'), 'none')
    assert.equal(await playMark.getAttribute('stroke'), 'currentColor')
    assert.equal(await playMark.getAttribute('aria-hidden'), 'true')
    const pause = page.getByRole('button', { name: 'Pause', exact: true })
    const record = page.getByRole('button', { name: 'Record unavailable', exact: true })
    assert.equal(await pause.locator('svg').getAttribute('stroke-width'), '1.85')
    assert.equal(await record.locator('svg').getAttribute('stroke-width'), '1.85')
    assert.ok(await record.isDisabled())

    assert.ok(await play.locator(".ds-btn-label").evaluate(el => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width > 20 }))
    if (evidence && !touch) {
      await page.locator("[data-sample=play]").screenshot({path:path.join(evidence,"kinora-play-default.png")})
      await play.focus();
      assert.equal(await play.evaluate(el => {const computed=getComputedStyle(el); return el.matches(':focus-visible') && computed.outlineStyle === 'solid' && computed.borderTopColor === 'rgba(0, 0, 0, 0)' }),true)
      await page.locator("[data-sample=play]").screenshot({path:path.join(evidence,"kinora-play-focus.png")})
      const r=await play.boundingBox();
      await page.mouse.move(r.x+r.width/2,r.y+r.height/2);
      await page.mouse.down();
      await page.locator("[data-sample=play]").screenshot({path:path.join(evidence,"kinora-play-pressed.png")})
      await page.mouse.up();
      await page.locator("[data-sample=switch]").screenshot({path:path.join(evidence,"kinora-switch-on.png")})
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-checked"),"false");
      await page.locator("[data-sample=switch]").screenshot({path:path.join(evidence,"kinora-switch-off.png")})
      await toggle.click();
    }
    if (touch) await play.tap()
    else { await play.focus(); await page.keyboard.press('Enter') }
    assert.equal(await page.getByRole('status', { name: 'Playback status' }).textContent(), 'Playing')
    const pictureTab = page.getByRole('tab', { name: 'Picture' })
    const languageTab = page.getByRole('tab', { name: 'Language' })
    const opacity = page.getByRole('slider', { name: 'Subtitle opacity' })
    assert.equal(await opacity.getAttribute('aria-valuetext'), '70%')
    if (touch) {
      const sliderBounds = await opacity.boundingBox()
      assert.ok(sliderBounds && sliderBounds.height >= 44)
      await opacity.tap({position:{x:Math.round(sliderBounds.width * .24),y:Math.round(sliderBounds.height / 2)}})
      assert.notEqual(await opacity.getAttribute('aria-valuetext'), '70%')
      await languageTab.tap()
    } else {
      await opacity.focus()
      await page.keyboard.press('ArrowRight')
      assert.equal(await opacity.getAttribute('aria-valuetext'), '75%')
      await pictureTab.focus()
      await page.keyboard.press('ArrowRight')
      assert.equal(await languageTab.evaluate(el => el === document.activeElement), true)
    }
    assert.equal(await languageTab.getAttribute('aria-selected'), 'true')
    assert.equal(await opacity.isVisible(), false)
    const language = page.getByRole('combobox', { name: 'Preferred audio' })
    await language.selectOption('fr')
    assert.equal(await language.inputValue(), 'fr')
    const request = page.getByRole('button', { name: 'Request playback' })
    await request.click()
    assert.equal(await request.getAttribute('aria-busy'), 'true')
    assert.equal(await request.getAttribute('aria-disabled'), 'true')
    await page.getByRole('button', {name: 'Acknowledge demo request'}).click()
    assert.equal(await request.getAttribute('aria-busy'), null)
    assert.ok(await page.getByText('Playback acknowledged', {exact:true}).isVisible())
    if (process.env.KINORA_LAB_CHECK_MOUSE_PULL === '1' && !touch) {
      const pullContext = await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'no-preference',serviceWorkers:'block'})
      try {
        const p = await pullContext.newPage()
        await p.goto(new URL('/prism-controls-lab.html', origin).href)
        await p.getByLabel('Try Play mouse pull').check()
        const candidate = p.getByRole('button', {name:'Play',exact:true})
        const count = p.getByLabel('Play activations')
        assert.equal(await count.textContent(), '0')
        const box = await candidate.boundingBox()
        const x = box.x + box.width / 2
        const y = box.y + box.height / 2
        await p.mouse.move(x,y)
        await p.mouse.down()
        await p.mouse.move(x+24,y+4)
        await p.waitForFunction(() => document.querySelector('[data-sample=play] button')?.getAttribute('data-lab-pulling') === 'true')
        assert.notEqual(await candidate.evaluate(el => getComputedStyle(el).translate), 'none')
        await p.mouse.up()
        assert.equal(await count.textContent(), '0')
        assert.equal(await candidate.getAttribute('data-lab-pulling'), null)
        await candidate.click()
        assert.equal(await count.textContent(), '1')
        await candidate.focus()
        await p.keyboard.press('Enter')
        assert.equal(await count.textContent(), '2')
        await p.getByLabel('Material tier').selectOption('solid')
        await p.mouse.move(x,y)
        await p.mouse.down()
        await p.mouse.move(x+24,y+4)
        assert.equal(await candidate.getAttribute('data-lab-pulling'), null)
        await p.mouse.up()
      } finally { await pullContext.close() }
    }
    const target = await toggle.boundingBox()
    assert.ok(target.height >= 44)
    assert.ok(target.x >= 0 && target.x + target.width <= width)
    assert.equal(await page.locator('canvas').count(), 0)
    assert.equal(await toggle.evaluate(el => getComputedStyle(el).transitionDuration), '0s')
    assert.notEqual(await toggle.evaluate(el => getComputedStyle(el).backgroundImage), 'none')
    for (const tier of ['lightweight', 'solid']) {
      await page.getByLabel('Material tier').selectOption(tier)
      assert.equal(await toggle.evaluate(el => getComputedStyle(el).backgroundImage), 'none')
      assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    }
    await page.getByLabel('Material tier').selectOption('balanced')
    const optics = page.getByLabel('Play optics')
    const stage = page.locator('[data-sample=play]')
    await optics.selectOption('standard')
    const geometry = await play.boundingBox()
    const standard = await stage.screenshot(evidence ? {path:path.join(evidence,`optics-v4-${width}.png`)} : {})
    await optics.selectOption('trial')
    const trialGeometry = await play.boundingBox()
    assert.deepEqual(trialGeometry && geometry && [trialGeometry.width, trialGeometry.height], geometry && [geometry.width, geometry.height])
    if (await page.evaluate(() => CSS.supports('mask-composite', 'exclude'))) {
      assert.ok(await play.evaluate(el => getComputedStyle(el, '::before').maskComposite.startsWith('exclude')))
      const trial = await stage.screenshot(evidence ? {path:path.join(evidence,`optics-v5-${width}.png`)} : {})
      assert.notDeepEqual(trial, standard)
      if (!touch && evidence) {
        await page.keyboard.press('Tab')
        await play.focus()
        assert.equal(await play.evaluate(el => el.matches(':focus-visible')), true)
        await stage.screenshot({path:path.join(evidence,'optics-v5-1440-focus.png')})
      }
      const reduce = page.getByLabel('Reduce transparency')
      await reduce.check()
      assert.equal(await page.locator('html').getAttribute('data-material-tier'), 'solid')
      assert.equal(await play.evaluate(el => getComputedStyle(el, '::before').content), 'none')
      if (evidence) await stage.screenshot({path:path.join(evidence,`optics-reduced-${width}.png`)})
      await reduce.uncheck()
      const choice = page.getByLabel('Lab theme')
      const accents = new Set()
      for (const appearance of ['dim-charcoal','midnight-slate','saved-look']) {
        await choice.selectOption(appearance)
        await page.getByRole('heading', {name:'Controls lab', exact:true}).click()
        assert.equal(await play.evaluate(el => el.matches(':focus-visible')), false)
        const palette = await play.evaluate(el => getComputedStyle(el).getPropertyValue('--accent').trim())
        assert.ok(palette)
        accents.add(palette)
        if (evidence) {
          await stage.screenshot({path:path.join(evidence,`optics-${appearance}-${width}.png`)})
          if (!touch) {
            await page.keyboard.press('Tab')
            await play.focus()
            assert.equal(await play.evaluate(el => el.matches(':focus-visible')), true)
            await stage.screenshot({path:path.join(evidence,`optics-${appearance}-${width}-focus.png`)})
          }
        }
      }
      assert.equal(accents.size, 3)
      await choice.selectOption('dim-charcoal')
      const stageChoice = page.getByLabel('Optical stage')
      await stageChoice.selectOption('neutral')
      await page.getByRole('heading',{name:'Controls lab',exact:true}).click()
      assert.equal(await play.evaluate(el => el.matches(':focus-visible')), false)
      const visual = page.getByLabel('Play visual')
      await visual.selectOption('previous')
      await page.getByRole('heading',{name:'Controls lab',exact:true}).click()
      const previousGeometry = await play.boundingBox()
      const prior = await stage.screenshot(evidence ? {path:path.join(evidence,`play-neutral-before-${width}.png`)} : {})
      await visual.selectOption('crisp')
      await page.getByRole('heading',{name:'Controls lab',exact:true}).click()
      const crispGeometry = await play.boundingBox()
      assert.deepEqual(crispGeometry && [crispGeometry.width, crispGeometry.height], previousGeometry && [previousGeometry.width, previousGeometry.height])
      const crisp = await stage.screenshot(evidence ? {path:path.join(evidence,`play-neutral-redo-${width}.png`)} : {})
      assert.notDeepEqual(crisp, prior)
      if (process.env.KINORA_LAB_CHECK_LABEL_REFINEMENT === '1') {
        const v6Font = await play.locator('.ds-btn-label').evaluate(el => parseFloat(getComputedStyle(el).fontSize))
        await visual.selectOption('refined')
        await page.getByRole('heading',{name:'Controls lab',exact:true}).click()
        const refinedGeometry = await play.boundingBox()
        const refinedFont = await play.locator('.ds-btn-label').evaluate(el => parseFloat(getComputedStyle(el).fontSize))
        assert.ok(refinedFont >= v6Font * 1.06)
        assert.deepEqual(refinedGeometry && [refinedGeometry.width, refinedGeometry.height], crispGeometry && [crispGeometry.width, crispGeometry.height])
        const refined = await stage.screenshot(evidence ? {path:path.join(evidence,`play-neutral-refined-${width}.png`)} : {})
        assert.notDeepEqual(refined, crisp)
        if (process.env.KINORA_LAB_CHECK_ALIGNMENT === '1') {
          const readGeometry = () => play.evaluate(el => {
            const rect = el.getBoundingClientRect()
            const stack = el.querySelector('.kp-lab-playback-stack').getBoundingClientRect()
            return { button: [rect.width, rect.height], stack: [stack.left - rect.left, stack.top - rect.top] }
          })
          const unaligned = await readGeometry()
          await visual.selectOption('aligned')
          await page.getByRole('heading',{name:'Controls lab',exact:true}).click()
          const balanced = await readGeometry()
          assert.deepEqual(balanced.button, unaligned.button)
          assert.ok(Math.abs(balanced.stack[0] - unaligned.stack[0] + 3) < .2)
          assert.ok(Math.abs(balanced.stack[1] - unaligned.stack[1] - 2.5) < .2)
          assert.equal(await play.locator('.kp-lab-playback-stack').evaluate(el => getComputedStyle(el).insetInlineStart), '-3px')
          if (evidence) await stage.screenshot({path:path.join(evidence,`play-neutral-aligned-${width}.png`)})
          if (evidence && !touch) {
            await page.keyboard.press('Tab')
            await play.focus()
            assert.equal(await play.evaluate(el => el.matches(':focus-visible')), true)
            await stage.screenshot({path:path.join(evidence,'play-neutral-aligned-focus-1440.png')})
          }
          await choice.selectOption('midnight-slate')
          assert.ok(await play.locator('.kp-lab-playback-stack').evaluate(el => getComputedStyle(el).insetBlockStart === '2.5px'))
          await choice.selectOption('saved-look')
          assert.ok(await play.locator('.kp-lab-playback-stack').evaluate(el => getComputedStyle(el).insetInlineStart === '-3px'))
          await choice.selectOption('dim-charcoal')

        }
        await visual.selectOption('crisp')
        await page.getByRole('heading',{name:'Controls lab',exact:true}).click()
      }
      if (evidence) await stage.screenshot({path:path.join(evidence,`optics-neutral-v5-${width}.png`)})
      if (evidence && !touch) {
        await page.keyboard.press('Tab')
        await play.focus()
        assert.equal(await play.evaluate(el => el.matches(':focus-visible')),true)
        await stage.screenshot({path:path.join(evidence,'play-neutral-redo-focus-1440.png')})
      }
      await optics.selectOption('standard')
      if (evidence) await stage.screenshot({path:path.join(evidence,`optics-neutral-v4-${width}.png`)})
      await stageChoice.selectOption('preset')
      await optics.selectOption('trial')
      assert.equal(await page.evaluate(() => localStorage.length), 0)
      for (const fallback of ['lightweight','solid']) {
        await page.getByLabel('Material tier').selectOption(fallback)
        assert.equal(await play.evaluate(el => getComputedStyle(el, '::before').content), 'none')
      }
      await page.getByLabel('Material tier').selectOption('balanced')
    }
    if (process.env.KINORA_LAB_CHECK_OWNED_BEND === '1') {
      const stageChoice = page.getByLabel('Optical stage')
      const scene = page.locator('.kp-lab-owned-scene')
      await optics.selectOption('trial')
      for (const tone of ['dark','bright']) {
        await stageChoice.selectOption(`owned-${tone}`)
        const warp = page.getByLabel('V9 bend owned scene')
        await warp.uncheck()
        await page.getByRole('heading',{name:'Controls lab',exact:true}).click()
        const originalRect = await play.boundingBox()
        const originalPaths = await scene.locator('polyline').count()
        const before = await stage.screenshot(evidence ? {path:path.join(evidence,`owned-${tone}-v8-${width}.png`)} : {})
        await warp.check()
        await page.getByRole('heading',{name:'Controls lab',exact:true}).click()
        const bentRect = await play.boundingBox()
        assert.deepEqual(bentRect, originalRect)
        assert.equal(await scene.locator('polyline').count(), originalPaths * 2)
        assert.ok(await scene.locator('.kp-lab-owned-bend').isVisible())
        assert.notEqual(await scene.locator('polyline').nth(4).getAttribute('points'), await scene.locator('.kp-lab-owned-bend polyline').nth(4).getAttribute('points'))
        const after = await stage.screenshot(evidence ? {path:path.join(evidence,`owned-${tone}-v9-${width}.png`)} : {})
        assert.notDeepEqual(after,before)
        if (!touch) {
          await page.keyboard.press('Tab')
          await play.focus()
          assert.equal(await play.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid'),true)
          if (evidence) await stage.screenshot({path:path.join(evidence,`owned-${tone}-v9-focus-${width}.png`)})
          await page.keyboard.press('Enter')
        } else await play.tap()
        assert.equal(await page.getByRole('status',{name:'Playback status'}).textContent(),'Playing')
        for (const fallback of ['lightweight','solid']) {
          await page.getByLabel('Material tier').selectOption(fallback)
          assert.equal(await scene.locator('.kp-lab-owned-bend').isVisible(),false)
        }
        await page.getByLabel('Material tier').selectOption('balanced')
        await warp.uncheck()
      }
      await stageChoice.selectOption('preset')
    }
    await optics.selectOption('standard')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await pictureTab.click()
    const disclosure = page.getByRole('group', {name:'Device details'})
    const audio = disclosure.locator('summary').filter({hasText:'Audio'})
    const display = disclosure.locator('summary').filter({hasText:'Display'})
    if (touch) {
      await audio.tap()
      await display.tap()
    } else {
      await audio.focus()
      await page.keyboard.press('Enter')
      assert.ok(await page.getByText('Original language when available.').isVisible())
      await display.focus()
      await page.keyboard.press('Space')
    }
    assert.equal(await page.getByText('Original language when available.').isVisible(), false)
    assert.ok(await page.getByText('Current theme is a lab setting only.').isVisible())
    assert.notEqual(await page.getByRole('progressbar', {name:'Subtitle opacity preview'}).getAttribute('aria-valuenow'), '70')
    const light = page.getByLabel('Lab theme')
    await light.selectOption('light')
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    assert.ok(await audio.evaluate(el => el.getBoundingClientRect().height >= 44))
    if (evidence) await page.screenshot({path:path.join(evidence,`prism-light-${width}.png`),fullPage:true})
    await light.selectOption('dim-charcoal')
    if (evidence) await page.getByRole('tablist', {name:'Playback preferences'}).locator('..').screenshot({path:path.join(evidence,`prism-selection-${width}.png`)})
    if (touch) await pause.tap()
    else { await pause.focus(); await page.keyboard.press('Enter') }
    assert.equal(await page.getByRole('status', {name:'Playback status'}).textContent(), 'Paused')
    assert.ok(await record.isDisabled())
    if (evidence) await page.getByRole('group',{name:'Playback actions'}).screenshot({path:path.join(evidence,`playback-marks-${width}.png`)})
    assert.deepEqual(consoleErrors, [])
    if (evidence) await page.screenshot({ path: path.join(evidence, `prism-${width}.png`), fullPage: true })
    console.log(JSON.stringify({ width, input: touch ? 'touch' : 'keyboard', checked: true, action: 'Playing', minimumHeight: target.height, balancedHighlight: true, solidLightweightNoHighlight: true, reducedMotion: true, canvases: 0, tabControlled: true, nativeSelect: 'fr', nativeSliderInput: touch ? 'touch' : 'keyboard', pendingAndAcknowledged: true }))
    await context.close()
  }
} finally { await browser.close() }
