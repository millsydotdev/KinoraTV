#!/usr/bin/env node
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
const repo=path.resolve(process.env.REPO??'.')
const proto='docs/design/spatial-glass-programme/onboarding-phase4-prototype'
const base=new URL(process.env.KINORA_ORIGIN??'http://invalid.invalid')
const expected=process.env.KINORA_E2E_EXPECTED_SHA
const wp=process.env.PW_REQUIRE
const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
const red=process.env.KINORA_120_EXPECT==='old'
assert.ok(base.hostname==='127.0.0.1'&&base.protocol==='http:'&&base.pathname==='/'&&!base.hash&&!base.search&&!base.username&&!base.password&&expected&&evidence&&wp)
const git=(...a)=>execFileSync('git',a,{cwd:repo})
const digest=(x)=>createHash('sha256').update(x).digest('hex')
const revision=git('rev-parse','HEAD').toString().trim()
assert.equal(revision,expected)
const delta=digest(git('diff','--binary','HEAD','--',proto))
if(process.env.KINORA_REVIEWED_DIFF_SHA) assert.equal(delta,process.env.KINORA_REVIEWED_DIFF_SHA)
else assert.equal(git('status','--porcelain','--untracked-files=no','--',proto).toString(),'')
assert.equal(git('diff','--name-only','HEAD','--','src','public','src-tauri','index.html','package.json').toString(),'')
const built=await readFile(path.join(repo,proto,'dist/client/index.html'))
const served=await fetch(base)
assert.ok(served.ok);assert.equal(digest(Buffer.from(await served.arrayBuffer())),digest(built))
const req=createRequire(path.resolve(wp))
const {chromium}=req('playwright-core')
const override=process.env.KINORA_CHROMIUM
const pack=override?null:req('@sparticuz/chromium')
const engine=pack?.default??pack
const browser=await chromium.launch({executablePath:override??await engine.executablePath(),args:engine?.args,headless:true})

await mkdir(evidence,{recursive:true})
const report={revision,delta,red,builtIndex:digest(built),browser:browser.version(),cases:[]}
const widths={desktop:[1440,900,false],phone:[390,844,true],tv:[1920,1080,false]}
async function scenario(label,mode,run) {
  const [width,height,touch]=widths[mode]
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block'})
  const page=await ctx.newPage()
  const out={label,width,height,touch,observed:[]}
  report.cases.push(out)
  const external=[],errors=[]
  page.setDefaultTimeout(5500)
  page.on('pageerror',e=>errors.push(e.message))
  try {
    await ctx.route('**/*',r=> {
      const u=new URL(r.request().url())
      if(u.origin===base.origin||u.protocol==='data:')return r.continue()
      external.push(u.origin);return r.abort()
    })
    await page.goto(base.href)
    const main=page.locator('main.op-main'),footer=page.locator('.op-footer')
    const button=(name,scope=main)=>scope.getByRole('button',{name,exact:typeof name==='string'})
    const hit=async loc=>{if(touch)await loc.tap();else{await loc.focus();await page.keyboard.press('Enter')}}
    const press=(name,scope=main)=>hit(button(name,scope))
    const h1=name=>main.getByRole('heading',{name,level:1,exact:true}).waitFor()
    const fixture=main.locator('.op-result[role="status"]')
    const fixtureText=re=>fixture.filter({hasText:re})
    const field=name=>main.getByRole('textbox',{name,exact:true})
    const cap=async(name,observation={})=>{
      const bytes=await page.screenshot()
      await writeFile(path.join(evidence,label+'-'+mode+'-'+name+'.png'),bytes)
      out.observed.push({name,imageSHA:digest(bytes),...observation})
    }
    const welcome=main.getByRole('region',{name:'Welcome',exact:true})
    await welcome.waitFor()
    await run({page,main,footer,button,hit,press,h1,fixture,fixtureText,field,cap,welcome})
    assert.deepEqual(external,[]);assert.deepEqual(errors,[])
  } finally{await ctx.close()}
}
const title={podcasts:'Add a podcast feed',books:'Add books'}
const radio='Set up radio', live='Add Live TV'
const locked=new Date('2026-10-01T12:00:00.000Z')
async function freeze(page){
  await page.clock.install({time:locked})
  await page.clock.pauseAt(new Date(locked.getTime()+1000))
}
async function backScenario(api,pending){
 const {page,main,footer,button,hit,press,h1,fixture,fixtureText,field,cap,welcome}=api
 await press(/^Music & Radio(?:$| )/,welcome)
 await press(/^Easy Setup(?:$| )/,welcome)
 await h1(live)
 const playlist='https://playlist.example/for-tv.m3u'
 await field('Playlist address').fill(playlist)
 await press('Continue',footer)
 await h1(radio)
 await field('Station address').fill('https://radio.example/station')
 if(pending)await freeze(page)
 await press('Preview station')
 if(pending)assert.ok(await fixtureText(/Checking a local prototype fixture/).isVisible())
 else await fixtureText(/radio station is ready/).waitFor()
 if(pending)await page.keyboard.press('Escape')
 else await press('Back',footer)
 await h1(live)
 assert.equal(await field('Playlist address').inputValue(),playlist)
 if(pending)await page.clock.runFor(351)
 const foreign=await fixtureText(/radio station is ready/).isVisible()
 const add=await button('Add fixture to review').isVisible()
 assert.equal(foreign,red);assert.equal(add,red)
 if(pending)await page.clock.resume()
 await cap('back-outcome',{foreign,add,deadlineControlled:pending})
 await press('Preview import')
 await fixtureText(/playlist import is ready/).waitFor()
 await cap('own-tv-preview')
}
async function competing({page,main,footer,button,press,h1,fixtureText,field,cap,welcome},kind){
 const book=kind==='books'
 await press(/^TV$/,welcome)
 await press(book?/^Books(?:$| )/:/^Podcasts(?:$| )/,welcome)
 await press(/^Easy Setup(?:$| )/,welcome)
 if(book){await h1('Explore audiobooks');await press('Continue',footer)}
 await h1(title[kind])
 const url=book?'https://books.example/opds':'https://podcast.example/feed.xml'
 const label=book?'Catalogue address':'Podcast feed'
 const preview=book?'Preview catalogue':'Preview feed'
 const local=book?'Use sample book file':'Load OPML fixture'
 const copy=book?'Prototype fixture: example.epub is ready. No file was opened.':'Prototype fixture: 3 example feeds are ready to review.'
 const old=book?/OPDS catalogue is ready/:/podcast feed is ready/
 await field(label).fill(url)
 await press(preview)
 await fixtureText(old).waitFor()
 await cap('unopposed-preview')
 // Edit the actual field to invalidate the settled control before timed replay.
 await field(label).fill(url+'/retry')
 await freeze(page)
 await press(preview)
 assert.ok(await fixtureText(/Checking a local prototype fixture/).isVisible())
 await press(local)
 await page.clock.runFor(351)
 const stale=await fixtureText(old).isVisible()
 const kept=await main.getByText(copy,{exact:true}).isVisible()
 const add=await button('Add fixture to review').isVisible()
 assert.equal(stale,red);assert.equal(add,red);assert.equal(kept,!red)
 await page.clock.resume()
 await cap('latest-intent',{stale,kept,add})
}
async function tvCase({page,main,button,press,h1,field,cap,welcome}){
 await press('TV view',page.locator('.op-topbar'))
 await press('Advanced Setup',welcome)
 await press('Live TV sources',page.locator('aside.op-rail'))
 await h1(live)
 const provider=button(/^Provider account/)
 const checkbox=main.getByRole('checkbox',{name:/^Add an optional programme guide/})
 const label=main.locator('label.ds-checkbox-label').filter({hasText:'Add an optional programme guide'})
 const bounds=await label.boundingBox()
 assert.ok(bounds&&bounds.width>0&&bounds.height>0)
 const active=loc=>loc.evaluate(el=>el===document.activeElement)
 await provider.focus();await page.keyboard.press('ArrowDown')
 const reached=await active(checkbox)
 assert.equal(reached,!red,'real directional Down must reach native checkbox, never focus the label')
 const nativeTabWitness=async()=>{
   // Baseline RED established by ArrowDown; traverse the real tab sequence to test unaffected Space.
   await provider.focus()
   for(let i=0;i<9&&!await active(checkbox);i++)await page.keyboard.press('Tab')
 }
 if(red)await nativeTabWitness()
 assert.ok(await active(checkbox),'native checkbox remains reachable by Tab')
 await page.keyboard.press('Space')
 assert.ok(await checkbox.isChecked())
 await field('Example programme guide').waitFor()
 await page.keyboard.press('ArrowUp')
 assert.equal(await active(provider),!red,'checkbox cannot be a directional trap')
 const textbox=field('Example programme guide')
 await textbox.fill('sample')
 await textbox.focus()
 await page.keyboard.press('End');await page.keyboard.press('ArrowLeft')
 assert.ok(await active(textbox))
 assert.equal(await textbox.evaluate(el=>el.selectionStart),5)
 await cap('native-checkbox',{reached,bounds,stillTextbox:true})
}
async function modeRoundtrip({page,main,press,h1,fixture,fixtureText,field,cap,welcome}){
 const top=page.locator('.op-topbar'),rail=page.locator('aside.op-rail')
 const route=name=>page.locator('.op-shell[data-route="'+name+'"]').waitFor()
 await press(/^Easy Setup(?:$| )/,welcome)
 await h1(live)
 const draft='https://playlist.example/mode-roundtrip.m3u'
 await field('Playlist address').fill(draft)
 await freeze(page)
 await press('Preview import')
 assert.ok(await fixtureText(/Checking a local prototype fixture/).isVisible())
 await press('Advanced',top)
 await route('advanced')
 await press('Guided Setup',top)
 await h1(live)
 await page.clock.runFor(351)
 assert.equal(await field('Playlist address').inputValue(),draft)
 await fixture.waitFor({state:'hidden'})
 assert.equal(await main.getByRole('button',{name:'Add fixture to review',exact:true}).count(),0)
 await page.clock.resume()
 await cap('draft-owned-no-stale-result')
 await press('Advanced',top)
 await route('advanced')
 await press('Save and leave',rail)
 await route('welcome')
 await page.reload()
 await welcome.waitFor()
 await press(/^Resume setup(?:$| )/,welcome)
 await route('advanced')
 await press('Guided Setup',top)
 await h1(live)
 assert.equal(await field('Playlist address').inputValue(),draft)
 await fixture.waitFor({state:'hidden'})
 await cap('cold-resume-workspace-and-original-draft')
}
async function modalBoundary({page,main,press,h1,cap,welcome}){
 await press('TV view',page.locator('.op-topbar'))
 await press('Advanced Setup',welcome)
 await press('Privacy and permissions',page.locator('aside.op-rail'))
 await h1('Review access before each action')
 const opener=main.getByRole('button',{name:'Review permission disclosure',exact:true})
 await opener.focus()
 await page.keyboard.press('Enter')
 const modal=page.getByRole('dialog',{name:'Review permission',exact:true})
 const first=modal.getByRole('button',{name:'Close dialog',exact:true})
 const last=modal.getByRole('button',{name:'Cancel',exact:true})
 await first.waitFor()
 const active=async(control)=>{
   await page.waitForFunction(id=>document.activeElement?.closest('[role="dialog"]')?.getAttribute('aria-labelledby')===id,await modal.getAttribute('aria-labelledby'))
   assert.ok(await control.evaluate(el=>el===document.activeElement))
 }
 await active(first)
 await page.keyboard.press('Shift+Tab');await active(last)
 await page.keyboard.press('Tab');await active(first)
 await page.keyboard.press('ArrowDown')
 assert.ok(await modal.evaluate(el=>el.contains(document.activeElement)&&document.activeElement!==el.querySelector('[aria-label="Close dialog"]')))
 await cap('modal-keyboard-and-directional-contained')
 await page.keyboard.press('Escape')
 await modal.waitFor({state:'hidden'})
 assert.ok(await opener.evaluate(el=>el===document.activeElement))
 await h1('Review access before each action')
 assert.equal(await page.locator('.op-shell').getAttribute('data-route'),'task')
 await cap('escape-restored-exact-opener-not-workspace')
}

try{
 if(!process.env.KINORA_120_CASE||process.env.KINORA_120_CASE==='back'){
   await scenario('back-settled','desktop',a=>backScenario(a,false))
   await scenario('back-settled','phone',a=>backScenario(a,false))
   await scenario('back-pending','desktop',a=>backScenario(a,true))
 }
 if(!process.env.KINORA_120_CASE||process.env.KINORA_120_CASE==='local'){
   await scenario('local-podcasts','desktop',a=>competing(a,'podcasts'))
   await scenario('local-books','desktop',a=>competing(a,'books'))
 }
 if(!process.env.KINORA_120_CASE||process.env.KINORA_120_CASE==='tv')await scenario('tv-checkbox','tv',tvCase)
 if(process.env.KINORA_120_CASE==='mode')await scenario('mode-switch','desktop',modeRoundtrip)
 if(process.env.KINORA_120_CASE==='modal')await scenario('modal-boundary','tv',modalBoundary)
 assert.ok(report.cases.length)
}finally{
 await browser.close()
 await writeFile(path.join(evidence,'a13-report.json'),JSON.stringify(report,null,2))
}

