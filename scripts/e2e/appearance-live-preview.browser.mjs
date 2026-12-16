#!/usr/bin/env node
// Actual Appearance draft, preview, discard and apply journey for original #006.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const root = path.resolve(process.env.KINORA_APP_ROOT ?? fileURLToPath(new URL('../../', import.meta.url)))
const revision = execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const distSha = sha(readFileSync(path.join(root, 'dist/index.html')))
const sourceDiffSha = sha(execFileSync('git', ['-C', root, 'diff', '--binary', 'HEAD', '--', 'src']))
const width = Number(process.env.KINORA_006_WIDTH)
const phase = process.env.KINORA_006_PHASE
const modules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const browserRequire = createRequire(existsSync(modules) ? path.join(modules, '..', 'package.json') : import.meta.url)
const { chromium } = browserRequire('playwright-core')
const chromiumModule = process.env.KINORA_CHROMIUM ? undefined : browserRequire('@sparticuz/chromium')
const bin = chromiumModule?.default ?? chromiumModule
const port = Number(process.env.KINORA_E2E_PORT ?? 4195)
const origin = `http://127.0.0.1:${port}`
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')

assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Run npm run build first')
mkdirSync(evidenceDir, { recursive: true })

const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
})

async function checkLivePreview(page, assert, {width, phase}) {
  assert.ok([1440,390].includes(width));
  assert.ok(['baseline','candidate'].includes(phase));
  const activate = l => width===390 ? l.tap() : l.press('Enter');
  const prefs = () => page.evaluate(() => localStorage.getItem('kinora.prefs.v2'));
  const saved = await prefs();
  assert.ok(saved,'fixture must preseed committed prefs');
  const base = JSON.parse(saved);
  const root = page.locator('html');
  const oldTheme = await root.getAttribute('data-theme');
  const newTheme = oldTheme==='light' ? 'dark' : 'light';
  const newAccent = base.accent==='teal' ? 'red' : 'teal';
  const fine=page.locator('summary[data-tour="appearance-fine-tune"]');
  const opener=page.getByRole('button',{name:'Popout live preview',exact:true});
  const modal=page.getByRole('dialog',{name:'Live Interface Preview',exact:true});
  const draft = async () => {
    await fine.waitFor();
    if (!await fine.evaluate(el=>el.parentElement.open)) await activate(fine);
    await activate(page.getByRole('radiogroup',{name:'Theme mode'}).getByRole('radio',{name:new RegExp('^'+newTheme+'\\b','i')}));
    await activate(page.getByRole('radio',{name:'Accent '+newAccent,exact:true}));
    await page.waitForFunction(t=>document.documentElement.dataset.theme===t,newTheme);
    assert.equal((await root.evaluate(el=>getComputedStyle(el).getPropertyValue('--accent'))).trim().toLowerCase(),newAccent==='teal'?'#0b7d74':'#e50d24');
  };
  async function preview(theme,accent) {
    await activate(opener);
    await modal.waitFor();
    assert.equal(await modal.locator('.settings-mini-preview-box').getAttribute('data-theme'),theme);
    assert.equal(await modal.locator('p').first().innerText(),'Live preview of Kinora using theme: '+theme+' and accent: '+accent+'.');
    await activate(modal.getByRole('button',{name:'Done',exact:true}));
    await modal.waitFor({state:'hidden'});
  }
  await draft();
  assert.equal(await prefs(),saved);
  if(phase==='baseline') {
    await preview(base.theme,base.accent);
    assert.notEqual(await root.getAttribute('data-theme'),base.theme);
  } else {
    await preview(newTheme,newAccent);
    const card=opener.locator('xpath=../..').locator('.settings-mini-preview-box');
    assert.equal(await card.getAttribute('data-theme'),newTheme);
  }
  assert.equal(await prefs(),saved);
  await activate(page.getByRole('button',{name:'Discard preview',exact:true}));
  await preview(phase==='candidate'?oldTheme:base.theme,base.accent);
  assert.equal(await prefs(),saved);
  if(phase==='candidate'){
    await draft();
    await activate(page.getByRole('button',{name:'Apply changes',exact:true}));
    await page.waitForFunction(({newTheme,newAccent})=>{
      const p=JSON.parse(localStorage.getItem('kinora.prefs.v2')||'{}');
      return p.theme===newTheme&&p.accent===newAccent;
    },{newTheme,newAccent});
    await page.reload();
    await fine.waitFor();
    if (!await fine.evaluate(el=>el.parentElement.open)) await activate(fine);
    await opener.waitFor();
    await preview(newTheme,newAccent);
  }
  return {width,phase,oldTheme,newTheme,newAccent};
}



let browser
try {
  for (let attempt = 0; ; attempt += 1) {
    if (preview.exitCode !== null || attempt === 80) throw new Error('Production preview did not start')
    if (await fetch(origin).then((response) => response.ok, () => false)) break
    await delay(125)
  }

  browser = await chromium.launch({
    args: bin?.args,
    executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath(),
    headless: true,
  })

  const context = await browser.newContext({ viewport: { width, height: width===390?844:900 }, hasTouch:width===390, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  await page.route('**/*', (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()))

  // Seed completed onboarding + sample content so we inspect Home and Appearance directly
  await page.addInitScript(() => {
    if (!localStorage.getItem('kinora.e2e.seeded')) {
      localStorage.setItem('kinora.e2e.seeded', '1')
      localStorage.setItem('kinora.version.v1','0.6.2')
      localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
        version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv', 'films', 'books'],
        completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
        startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
      }))
      localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: true, theme:'dark', themeMode:'dark', accent:'red' }))
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { id: 'default', name: 'QA Default', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
        { id: 'guest-profile', name: 'Guest', avatarColor: '#0b7d74', avatarIcon: 'sparkles', isKids: false, createdAt: 2 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'default')
    }
  })


  await page.goto(origin+'/settings/appearance',{waitUntil:'domcontentloaded'})
  await page.locator('summary[data-tour=appearance-fine-tune]').waitFor()
  const result=await checkLivePreview(page,assert,{width,phase})
  assert.deepEqual(errors.filter(e=>e.startsWith('pageerror:')),[])
  writeFileSync(path.join(evidenceDir,'receipt.json'),JSON.stringify({revision,sourceDiffSha,distSha,result},null,2))
} finally {
  await browser?.close()
  preview.kill()
}
