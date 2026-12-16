#!/usr/bin/env node
// P06.4: mounted Setup TV glyphs, bounds and alignment in Chromium; no physical-TV claim.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(process.env.REPO || '')
const origin = process.env.KINORA_ORIGIN
const out = process.env.KINORA_E2E_EVIDENCE_DIR
const expected = process.env.KINORA_E2E_EXPECTED_SHA
const tools = process.env.PW_REQUIRE
const local = origin && new URL(origin)
assert.ok(local?.protocol === 'http:' && local.hostname === '127.0.0.1' && local.pathname === '/' && out && expected && tools)
const sha = (value) => createHash('sha256').update(value).digest('hex')
const git = (args) => execFileSync('git', args, { cwd: root })
const head = git(['rev-parse','HEAD']).toString().trim()
assert.equal(head, expected)
const deltaSha = sha(git(['diff', '--binary', 'HEAD', '--', 'src', 'src-tauri/src', 'index.html', 'package.json', 'vite.config.*']))
if (process.env.KINORA_REVIEWED_DIFF_SHA) assert.equal(deltaSha, process.env.KINORA_REVIEWED_DIFF_SHA)
else assert.equal(git(['status','--porcelain','--untracked-files=no']).toString(), '', 'Verify a clean tracked checkout and its exact built dist')
const index = await readFile(path.join(root, 'dist/index.html'))
const served = new Uint8Array(await (await fetch(origin)).arrayBuffer())
assert.equal(sha(served), sha(index), 'Preview must serve the exact built index')
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
await mkdir(out, { recursive: true })
const require = createRequire(tools)
const { chromium } = require('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const bin = mod?.default ?? mod
const old='a277fe1868127ec0a9472289bd60f88ed7b1a6e7'
const alignment=process.env.KINORA_157_ICON_ALIGNMENT??'green'
assert.ok(['red','green'].includes(alignment))
if(alignment==='red')assert.equal(head,old)
for(const [file,hex] of Object.entries({'src/screens/Setup.tsx':'f40959eddf540bb009ed42f0e4f423a2cd2a444f','src/screens/Setup.css':'40e979d5c8e5ddc2d37d01dd92ade95c734ddeb9','src/components/Icon.tsx':'8d1a63e3378f5efebf52cc8f9fed5ea0e4df4c27'})){
 assert.equal(git(['rev-parse',old+':'+file]).toString().trim(),hex,file)
 const working=file.endsWith('/Setup.css')&&alignment==='green' ? 'f3e8bc34f1001aec64a027b5979901115c7dbe78' : hex
 assert.equal(git(['hash-object',file]).toString().trim(),working,'worktree '+file)
}
const browser = await chromium.launch({ executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath(), args: bin?.args?.filter(arg=>arg!=='--single-process'), headless: true })
const recordsByWidth=[]
try{
 for(const width of [1920,3840]){
  const height=width===1920?1080:2160
  const ctx=await browser.newContext({viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'})
  try{
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===local.origin?r.continue():r.abort())
  const page=await ctx.newPage()
  await page.addInitScript(version=>{
   if(localStorage.getItem('kinora.version.v1'))return
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:'tv',demoMode:false,contextualGuidance:false,soundFeedback:false}))
  },version)
  await page.goto(local.origin+'/setup')
  assert.equal(new URL(page.url()).pathname,'/setup')
const actions=page.locator('.setup-tv-welcome .setup-tv-actions')
await actions.waitFor()
const expected=['Easy Setup','Advanced Setup','Restore a backup','Explore sample content','Set up later']
const row=actions.locator(':scope > button, :scope > a')
assert.equal(await row.count(),expected.length)
const records=[]
for(const [i,name] of expected.entries()){
 const control=row.nth(i)
 const role=i===2?'link':'button'
 const named=actions.getByRole(role,{name:new RegExp('^'+name+'(?:[\\s·]|$)')}).and(control)
 await named.waitFor()
 const measured=await control.evaluate(el=>{
   const metric=(svg)=>{
     const r=svg.getBoundingClientRect()
     return {w:r.width,h:r.height,cy:r.y+r.height/2,l:r.left,r:r.right,
       top:r.top,bottom:r.bottom,role:svg.getAttribute('aria-hidden'),stroke:svg.getAttribute('stroke-width'),class:svg.getAttribute('class')}
   }
   const [first,last]=el.querySelectorAll(':scope > svg')
   const label=el.querySelector('strong').getBoundingClientRect()
   const box=el.getBoundingClientRect()
   return {first:metric(first),last:metric(last),label:{left:label.left,right:label.right},box:{left:box.left,right:box.right,top:box.top,bottom:box.bottom}}
 })
 assert.ok(measured.first.w>=24 && measured.first.h>=24)
 assert.ok(measured.last.w<measured.first.w)
 for(const icon of [measured.first,measured.last]){
   assert.equal(icon.role,'true')
   assert.ok(icon.l>=measured.box.left-1 && icon.r<=measured.box.right+1 && icon.top>=measured.box.top-1 && icon.bottom<=measured.box.bottom+1)
 }
 assert.ok(measured.first.r<=measured.label.left+1)
 records.push({name,...measured})
}
assert.equal(new Set(records.map(r=>r.first.stroke)).size,1)
const expectedGlyphs=['rocket','adjustments-horizontal','history','picture-in-picture','clock']
for(const [i,m] of records.entries()){
 assert.ok(m.first.class.split(' ').includes('tabler-icon-'+expectedGlyphs[i]), m.name+' primary glyph')
 assert.ok(m.last.class.split(' ').includes('tabler-icon-chevron-right'),m.name+' direction glyph')
 assert.ok(m.last.l>=m.first.r-1,'No overlapping icon bounds')
 const offset=Math.abs(m.first.cy-m.last.cy)
 if(alignment==='red'&&width===3840)assert.ok(offset>=24,m.name+' reproduced role misalignment offset '+offset)
 else assert.ok(offset<=2,m.name+' role alignment offset '+offset)
}
assert.equal(new Set(records.map(r=>r.last.stroke)).size,1)
await page.screenshot({path:path.join(out,width+'-157-tv-icon-role.png'),animations:'disabled'})
recordsByWidth.push({width,height,records})
  }finally{await ctx.close()}
 }
 const report={scope:'157-tv-icon-role',alignment,head,sourceDiffSha256:deltaSha,builtIndexSha256:sha(index),recordsByWidth,native:false}
 await writeFile(path.join(out,'157-tv-icon-role.json'),JSON.stringify(report,null,2)+'\n')
 console.log(JSON.stringify(report))
}finally{await browser.close()}
