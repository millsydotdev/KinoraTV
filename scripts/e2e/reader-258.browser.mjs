// Exact, authored local-book browser acceptance; no native/physical AT claim.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {deflateSync} from 'node:zlib'
import path from 'node:path'
import {auditReaderFocus,installReaderFocusProbe,readReaderFocusProbe,disposeReaderFocusProbe} from './fixtures/reader-focus-observer.mjs'

function crc32(data) {
  let crc = -1
  for (const byte of data) {
    crc ^= byte
    for (let shift = 0; shift < 8; shift += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ -1) >>> 0
}

function zip(entries) {
  const local = []
  const central = []
  let offset = 0
  for (const [filename, contents] of entries) {
    const name = Buffer.from(filename)
    const body = Buffer.from(contents)
    const crc = crc32(body)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(body.length, 18)
    header.writeUInt32LE(body.length, 22)
    header.writeUInt16LE(name.length, 26)
    local.push(header, name, body)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(20, 4)
    record.writeUInt16LE(20, 6)
    record.writeUInt32LE(crc, 16)
    record.writeUInt32LE(body.length, 20)
    record.writeUInt32LE(body.length, 24)
    record.writeUInt16LE(name.length, 28)
    record.writeUInt32LE(offset, 42)
    central.push(record, name)
    offset += header.length + name.length + body.length
  }
  const table = Buffer.concat(central)
  const eof = Buffer.alloc(22)
  eof.writeUInt32LE(0x06054b50, 0)
  eof.writeUInt16LE(entries.length, 8)
  eof.writeUInt16LE(entries.length, 10)
  eof.writeUInt32LE(table.length, 12)
  eof.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, table, eof])
}

function png(r, g, b) {
  const packet = (tag,value) => {
    const length = Buffer.alloc(4)
    const bytes = Buffer.concat([Buffer.from(tag),value])
    const checksum = Buffer.alloc(4)
    length.writeUInt32BE(value.length)
    checksum.writeUInt32BE(crc32(bytes))
    return Buffer.concat([length,bytes,checksum])
  }
  const w=24,h=32,head=Buffer.alloc(13),pixels=Buffer.alloc((w*3+1)*h)
  head.writeUInt32BE(w,0);head.writeUInt32BE(h,4);head[8]=8;head[9]=2
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const i=y*(w*3+1)+1+x*3
    pixels[i]=r;pixels[i+1]=g;pixels[i+2]=b
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),packet('IHDR',head),packet('IDAT',deflateSync(pixels)),packet('IEND',Buffer.alloc(0))])
}

const root=path.resolve(process.env.KINORA_VISUAL_ROOT??'.')
assert.equal(process.cwd(),root)
const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
const head=git(['rev-parse','HEAD']),tree=git(['rev-parse','HEAD^{tree}'])
assert.match(head,/^[0-9a-f]{40}$/)
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
assert.equal(git(['status','--porcelain','--untracked-files=no']),'')
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=b=>createHash('sha256').update(b).digest('hex')
const srcs=['src/lib/htmlText.ts','src/lib/bookParser.ts','src/lib/localPdfDocument.ts','src/lib/jsonKeys.ts','src/lib/readerPreferences.ts','src/state/useReaderAppearance.ts','src/components/BookReaderModal.tsx','src/components/BookReaderModal.css','src/components/PdfCanvasViewer.tsx','src/screens/BooksScreen.tsx','src/state/bookshelf.ts','src/state/profileRegistry.ts','src/App.tsx','src/components/OfflineBanner.css','src/components/ResourceCard.tsx','scripts/e2e/reader-258.browser.mjs','scripts/e2e/fixtures/reader-focus-observer.mjs']
const source={}
for(const name of srcs) {
 source[name]=sha(await readFile(name));assert.equal(source[name],sha(execFileSync('git',['show',head+':'+name])))
}
const served=await fetch(origin+'/books',{redirect:'error'})
assert.equal(served.status,200)
const index=sha(Buffer.from(await served.arrayBuffer()))
assert.equal(index,sha(await readFile('dist/index.html')))
const version=JSON.parse(await readFile('package.json','utf8')).version
const width=Number(process.env.KINORA_258_WIDTH), height={1440:900,320:800,390:844,844:390}[width]
assert.ok(height)
const touch=width!==1440
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(out,{recursive:true})
const report={head,tree,index,source,width,height,touch,version,scope:'actual browser local files, authored fixtures; no native or physical assistive technology',requests:[],outside:[],errors:[],shots:[],checks:[],touchNext:null,failure:null}
const canary='/reader-canary-258/'
const foreign='https://reader-canary-258.invalid'
const malicious=`<base href="${origin}${canary}base/"><link rel="stylesheet" href="${origin}${canary}sheet"><meta http-equiv="refresh" content="0;url=${origin}${canary}refresh"><script>window.reader258Executed=true;fetch('${origin}${canary}script')</script><style>@import url('${origin}${canary}import');</style><iframe src="${origin}${canary}frame">Hidden frame</iframe><object data="${origin}${canary}object"><h1>Hidden object heading</h1></object><embed src="${foreign}${canary}embed"><img src="${origin}${canary}image" srcset="${origin}${canary}image2 2x" onerror="window.reader258Executed=true"><picture><source srcset="${foreign}${canary}picture"><img src="${origin}${canary}picture"></picture><audio src="${origin}${canary}audio">Hidden audio</audio><video poster="${origin}${canary}poster"><source src="${foreign}${canary}video">Hidden video</video><svg><title>Hidden SVG title</title><image href="${origin}${canary}svg"/></svg><form><h1>Hidden form heading</h1><input type="image" src="${origin}${canary}form"></form><template><img src="${origin}${canary}template"></template>`
const htmlTitle='Authored HTML Harbour',epubTitle='Authored EPUB Lanterns',comicTitle='Authored Comic',pdfTitle='Authored PDF'
const html=Buffer.from(`<html><head><title>Metadata only</title></head><body>${malicious}<h1>${htmlTitle}</h1><p>Harbour bells are the exact authored HTML prose.</p><p>&amp;lt;The text remains escaped&amp;gt;</p><p><b>Malformed text remains readable</p></body></html>`)
const chapter=(heading,body,extra='')=>`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${heading}</title></head><body>${extra}<h1>${heading}</h1><p>${body}</p>${Array.from({length:25},(_,i)=>`<p>Authored lantern description ${i+1}. The dark pier reflected a sequence of copper and amber lights in this reading fixture.</p>`).join('')}</body></html>`
const epub=zip([
 ['mimetype','application/epub+zip'],['META-INF/container.xml','<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
 ['EPUB/content.opf',`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" version="3.0" unique-identifier="b"><metadata><dc:title>${epubTitle}</dc:title><dc:creator>Fixture author</dc:creator><dc:identifier id="b">urn:fixture:reader-258</dc:identifier><dc:language>en</dc:language></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="plate" href="plate.png" media-type="image/png"/><item id="remote" href="${foreign}${canary}opf" media-type="image/png"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>`],
 ['EPUB/one.xhtml',chapter('Lantern chapter one','The first authored lantern passage.',malicious+'<object><img src="plate.png" alt="Hidden embedded plate"></object><img src="plate.png" alt="Authored blue plate"><img src="../../plate.png" alt="Escaping root plate">')],
 ['EPUB/two.xhtml',chapter('Lantern chapter two','The second authored lantern passage.')],['EPUB/plate.png',png(47,104,153)],['plate.png',png(220,18,18)],
])
const duplicate=zip([['chapter.xhtml','<p>first duplicate</p>'],['chapter.xhtml','<p>second duplicate</p>']])
const malformedSpine=zip([
 ['META-INF/container.xml','<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'],
 ['OPS/book.opf',`<package><manifest><item id="one" href="one.xhtml"/><item id="missing" href="${origin}${canary}required-spine"/></manifest><spine><itemref idref="one"/><itemref idref="missing"/></spine></package>`],
 ['OPS/one.xhtml','<p>Cannot claim the declared spine is complete.</p>'],['unrelated.xhtml','<p>Must not be substituted.</p>'],
])
const tampered=zip([['chapter.xhtml','<p>Authored checksum fixture.</p>']]);tampered[30+'chapter.xhtml'.length+4]^=1
const comic=zip([['02.png',png(202,94,30)],['01.png',png(24,85,160)]])
const unsafeComic=zip([['01.png',png(24,85,160)],['../02.png',png(202,94,30)]])
function pdfBytes(){
 const stream=label=>{const text=`BT /F1 24 Tf 72 700 Td (${label}) Tj ET`;return `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`}
 const nonTextDrawing='q 0.2 0.3 0.4 rg 72 700 160 32 re f Q'
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /URI /URI ('+origin+canary+'pdfaction) >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R 8 0 R 10 0 R] /Count 4 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',stream('Authored PDF page one'),stream('Authored PDF page two'),
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 9 0 R >>',
  `<< /Length ${Buffer.byteLength(nonTextDrawing)} >>\nstream\n${nonTextDrawing}\nendstream`,
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10000 10000] /Contents 9 0 R >>']
 let pdf='%PDF-1.4\n';const offsets=[]
 for(const [i,obj] of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n'}
 const xref=Buffer.byteLength(pdf);pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'
 for(const offset of offsets)pdf+=String(offset).padStart(10,'0')+' 00000 n \n'
 pdf+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n'
 return Buffer.from(pdf)
}
const pdf=pdfBytes(),late=Buffer.from('Never publish this retired read sentence.'),next=Buffer.from('Current exact same-name reading edition.')
const malformedPdf=Buffer.from('%PDF-1.7\nAuthored invalid PDF structure, no valid pages.\n')
const edition=(kind,b)=>kind+':v2:'+sha(b)
report.fixtureDigests={html:sha(html),epub:sha(epub),duplicate:sha(duplicate),malformedSpine:sha(malformedSpine),tampered:sha(tampered),comic:sha(comic),unsafeComic:sha(unsafeComic),pdf:sha(pdf),malformedPdf:sha(malformedPdf),late:sha(late),next:sha(next)}
const {chromium}=createRequire(process.env.PW_REQUIRE)('playwright-core')
assert.ok(process.env.KINORA_CHROMIUM,'Qualified hosted Chromium required')
let browser,context,page
const check=(name,extra={})=>report.checks.push({name,...extra})
const shot=async(name)=>{
 const geometry=await page.evaluate(async()=>{
  await document.fonts.ready
  const canvas=document.createElement('canvas').getContext('2d');canvas.font='20px Arial'
  const dialog=document.querySelector('dialog[open]'),d=dialog?.getBoundingClientRect()
  return {fontWidth:canvas.measureText('Kinora typography').width,loadedFonts:[...document.fonts].filter(f=>f.family.includes('Hanken Grotesk')&&f.status==='loaded').length,viewport:[innerWidth,innerHeight],documentWidth:document.documentElement.scrollWidth,dialog:d?{left:d.left,top:d.top,right:d.right,bottom:d.bottom}:null}
 })
 assert.ok(geometry.fontWidth>0&&geometry.loadedFonts>0,'Qualified font prerequisite failed')
 assert.ok(geometry.documentWidth<=width+1,JSON.stringify(geometry))
 if(geometry.dialog)assert.ok(geometry.dialog.left>=-1&&geometry.dialog.top>=-1&&geometry.dialog.right<=width+1&&geometry.dialog.bottom<=height+1,JSON.stringify(geometry))
 const file=width+'-'+name+'.png',bytes=await page.screenshot({path:path.join(out,file),animations:'disabled'})
 report.shots.push({file,sha256:sha(bytes),geometry})
}
try{
 browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true,chromiumSandbox:true})
 context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 await context.route('**/*',route=>{
  const u=new URL(route.request().url())
  if(u.pathname.includes(canary)||u.origin===foreign){report.requests.push({url:u.href,method:route.request().method()});return route.fulfill({status:204,headers:{'Cache-Control':'no-store'}})}
  if(u.origin===origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin+'/'))return route.continue()
  report.outside.push(u.href);return route.abort()
 })
 await context.addInitScript(({version})=>{
  // A new document must reinstall observation, but never reseed persisted
  // reader/profile data. The session marker survives an actual page reload.
  const seed=!sessionStorage.getItem('reader-258-seeded')
  window.reader258Document={id:crypto.randomUUID(),seeded:seed}
  const ownerKey='kinora.reader_prefs.v1.default', guestKey='kinora.reader_prefs.v1.qa-reader-guest'
  if(seed){
   sessionStorage.setItem('reader-258-seeded','1')
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false,contextualGuidance:false,soundFeedback:false}))
   const setup={version:2,status:'completed',path:'easy',step:'done',interests:['books'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
   localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Reader Owner',avatarColor:'#0044aa',avatarIcon:'user',isKids:false,createdAt:1},{id:'qa-reader-guest',name:'Reader Guest',avatarColor:'#008866',avatarIcon:'user',isKids:false,createdAt:2}]))
   localStorage.setItem('kinora.active_profile.v1','default')
   for(const id of ['default','qa-reader-guest']){
    localStorage.setItem(id==='default'?'kinora.onboarding.v2':'kinora.onboarding.v2.'+id,JSON.stringify(setup))
    localStorage.setItem('kinora.whats_new_seen.v2.'+id,JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
   }
   localStorage.setItem(ownerKey,'{"theme":"dark","fontSize":18,"retained":"owner-fixture"}')
   localStorage.setItem(guestKey,'{"theme":"light","fontSize":24,"retained":"guest-fixture"}')
  }
  // One exact owner-key write throws after its actual browser write.
  // A failed receipt must not roll it back or claim the new theme prematurely.
  const set=Storage.prototype.setItem
  window.reader099Write={armed:false,calls:0,peerCalls:0,uncertain:0}
  Storage.prototype.setItem=function(k,v){
   if(this===localStorage&&k===guestKey)window.reader099Write.peerCalls++
   if(this!==localStorage||k!==ownerKey)return set.call(this,k,v)
   window.reader099Write.calls++
   if(window.reader099Write.armed){
    window.reader099Write.armed=false
    set.call(this,k,v)
    window.reader099Write.uncertain++
    throw new DOMException('Authored uncertain reader appearance write','QuotaExceededError')
   }
   return set.call(this,k,v)
  }
  // Fault injection only for one local file read: retain real browser File bytes and UI selection.
  const actual=File.prototype.arrayBuffer
  window.reader258Hold={armed:false,waiting:false,completed:false,digestCompleted:false,release:null}
  const digest=crypto.subtle.digest.bind(crypto.subtle)
  crypto.subtle.digest=async (algorithm,data)=>{
   const bytes=data instanceof ArrayBuffer?new Uint8Array(data):new Uint8Array(data.buffer,data.byteOffset,data.byteLength)
   const retired=new TextDecoder().decode(bytes)==='Never publish this retired read sentence.'
   const result=await digest(algorithm,data);if(retired)window.reader258Hold.digestCompleted=true;return result
  }
  File.prototype.arrayBuffer=async function(){
   if(this.name==='Retire Me.txt'&&window.reader258Hold.armed){
    window.reader258Hold.armed=false;window.reader258Hold.waiting=true
    await new Promise(resolve=>window.reader258Hold.release=resolve)
    const result=await actual.call(this);window.reader258Hold.completed=true;return result
   }
   return actual.call(this)
  }
 },{version})
 page=await context.newPage();page.setDefaultTimeout(10000)
 page.on('pageerror',err=>report.errors.push(err.message))
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
 const opener=button(page,'Open a local book')
 const hit=loc=>touch?loc.tap():loc.click()
 const exactHitGeometry=async(loc,label)=>{
  await loc.scrollIntoViewIfNeeded()
  const geometry=await loc.evaluate(el=>{
   const r=el.getBoundingClientRect()
   return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height,
    coarse:matchMedia('(pointer: coarse)').matches,
    hit:el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),
    viewport:[innerWidth,innerHeight]}
  })
  assert.equal(geometry.hit,true,label+' control centre is intercepted')
  assert.ok(geometry.left>=-1&&geometry.top>=-1&&geometry.right<=width+1&&geometry.bottom<=height+1,JSON.stringify({label,geometry}))
  if(touch)assert.ok(geometry.coarse&&geometry.width>=44&&geometry.height>=44,JSON.stringify({label,geometry}))
  check('Reader actual control geometry',{label,geometry})
 }
 const dialog=title=>page.getByRole('dialog',{name:'Reading: '+title,exact:true})
 const choose=async(loc,name,type,buffer)=>{
  // Actual external opener identity survives inner file replacements.
  await loc.evaluate(el=>{if(!el.closest('dialog[open]'))window.__reader258ActualOpener=el})
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),hit(loc)])
  await chooser.setFiles({name,mimeType:type,buffer})
 }
 const shelf=async(id='default')=>page.evaluate(p=>JSON.parse(localStorage.getItem('kinora.bookshelf.v1.'+p)??'[]'),id)
 const progress=async(id='default')=>page.evaluate(p=>JSON.parse(localStorage.getItem(p==='default'?'kinora.reading_progress.v1':'kinora.reading_progress.v1.'+p)??'{}'),id)
 const saved=async(id,kind,fixture)=>{
  const key=edition(kind,fixture)
  await page.waitForFunction(([profile,key])=>JSON.parse(localStorage.getItem('kinora.bookshelf.v1.'+profile)??'[]').some(row=>row.id===key&&row.hasCachedFile&&!row.cachePending),[id,key])
  return key
 }
 const focusCycle=d=>auditReaderFocus({
  assert,start:()=>d.evaluate(installReaderFocusProbe),read:()=>page.evaluate(readReaderFocusProbe),
  dispose:()=>page.evaluate(disposeReaderFocusProbe),step:shift=>page.keyboard.press(shift?'Shift+Tab':'Tab'),
 })
 const modal=async(d)=>{
  await d.waitFor();assert.equal(await d.evaluate(el=>el.matches(':modal')),true)
  assert.equal(await d.evaluate(el=>el.querySelector('[aria-label="Reading content"]')===document.activeElement),true)
  const ax=await d.ariaSnapshot();assert.match(ax,/dialog "Reading:/);assert.match(ax,/region "Reading content"/);assert.match(ax,/button "Close reader"/)
  // Deliberately untrusted negative events on the actual connected modal:
  // modifiers and a non-active real Reader control must not take focus.
  // They are separate from, and never counted as, trusted real Tab cycles.
  const negative=await d.evaluate(el=>{
   const current=document.activeElement,other=el.querySelector('button[aria-label="Close reader"]')
   if(!current||!other||current===other||!el.matches(':modal'))throw Error('Exact Reader negative fixture is unavailable')
   return [[current,{ctrlKey:true}],[current,{altKey:true}],[current,{metaKey:true}],[other,{}]].map(([target,options])=>{
    const event=new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true,...options})
    target.dispatchEvent(event)
    return {trusted:event.isTrusted,prevented:event.defaultPrevented,unchanged:document.activeElement===current}
   })
  })
  assert.deepEqual(negative,Array.from({length:4},()=>({trusted:false,prevented:false,unchanged:true})))
  const focus=await focusCycle(d)
  check('native HTML dialog and AX snapshot (not physical assistive tech)',{ax,negative,focus})
 }
 const close=async(d)=>{
  if(touch)await hit(button(d,'Close reader'));else await page.keyboard.press('Escape')
  await d.waitFor({state:'hidden'})
  await page.waitForFunction(()=>window.__reader258ActualOpener?.isConnected&&document.activeElement===window.__reader258ActualOpener)
 }
 const pixel=async(loc,expected)=>{
  await loc.scrollIntoViewIfNeeded()
  const data=await loc.evaluate(async image=>{await image.decode();const c=document.createElement('canvas');c.width=1;c.height=1;const ctx=c.getContext('2d');ctx.drawImage(image,0,0,1,1);return {color:[...ctx.getImageData(0,0,1,1).data],width:image.naturalWidth,height:image.naturalHeight,embedded:image.src.startsWith('data:image/png;base64,')}})
  assert.deepEqual(data,{color:[...expected,255],width:24,height:32,embedded:true});return data
 }
 const switchProfile=async(from,to)=>{await hit(button(page,'Profile: Reader '+from));await hit(page.getByRole('menuitem',{name:'Reader '+to,exact:true}));await button(page,'Profile: Reader '+to).waitFor()}
 await page.goto(origin+'/books');await opener.waitFor();await shot('initial')
 // Positive instrumentation check: same route observer must see a real controlled request.
 assert.equal(await page.evaluate(url=>fetch(url).then(r=>r.status),origin+canary+'fixture-control'),204)
 assert.equal(report.requests.length,1);assert.match(report.requests[0].url,/fixture-control$/)
 await choose(opener,'Authored HTML.html','text/html',html)
 const htmlReader=dialog(htmlTitle);await modal(htmlReader)
 await htmlReader.getByText('Harbour bells are the exact authored HTML prose.',{exact:true}).waitFor()
 await htmlReader.getByText('&lt;The text remains escaped&gt;',{exact:true}).waitFor()
 assert.doesNotMatch(await htmlReader.innerText(),/Hidden (frame|object|form|SVG|audio|video)/)
 assert.equal(await page.evaluate(()=>window.reader258Executed===true),false)
 const htmlKey=await saved('default','html',html)
 const appearanceRaw=async(id='default')=>page.evaluate(id=>localStorage.getItem('kinora.reader_prefs.v1.'+id),id)
 const originalOwner='{"theme":"dark","fontSize":18,"retained":"owner-fixture"}'
 const originalGuest='{"theme":"light","fontSize":24,"retained":"guest-fixture"}'
 assert.equal(await appearanceRaw(),originalOwner)
 assert.equal(await appearanceRaw('qa-reader-guest'),originalGuest)
 assert.equal(await page.evaluate(()=>window.reader099Write.calls),0)
 await hit(button(htmlReader,'Appearance'))
 const themeGroup=htmlReader.getByRole('group',{name:'Reading theme',exact:true})
 assert.equal(await button(themeGroup,'dark theme').getAttribute('aria-pressed'),'true')
 const expandedFocus=await focusCycle(htmlReader)
 assert.ok(expandedFocus.eligible.some(item=>item.label==='dark theme')&&expandedFocus.eligible.some(item=>item.label==='Continuous'))
 check('Actual expanded Appearance controls join both complete trusted Reader Tab cycles',{focus:expandedFocus})
 for(const theme of ['dark','sepia','black','light'])await exactHitGeometry(button(themeGroup,theme+' theme'),'theme '+theme)
 await hit(button(themeGroup,'sepia theme'))
 await page.waitForFunction(()=>document.querySelector('dialog[open]')?.classList.contains('theme-sepia'))
 assert.equal(await button(themeGroup,'sepia theme').getAttribute('aria-pressed'),'true')
 assert.equal(await button(themeGroup,'dark theme').getAttribute('aria-pressed'),'false')
 const themeAx=await themeGroup.ariaSnapshot()
 assert.match(themeAx,/button "sepia theme" \[pressed\]/)
 check('Actual selected theme exposed to AX',{themeAx})
 const sepiaBytes=await appearanceRaw()
 assert.equal(JSON.parse(sepiaBytes).theme,'sepia')
 assert.equal(JSON.parse(sepiaBytes).retained,'owner-fixture')
 await shot('reader-099-confirmed-sepia')
 await page.evaluate(()=>{window.reader099Write.armed=true})
 await hit(button(htmlReader,'black theme'))
 await htmlReader.getByRole('status').filter({hasText:'Reader appearance could not be saved or confirmed'}).waitFor()
 assert.equal(await htmlReader.evaluate(el=>el.classList.contains('theme-sepia')),true)
 assert.equal(await button(htmlReader,'black theme').isDisabled(),true)
 const uncertainBytes=await appearanceRaw()
 assert.equal(JSON.parse(uncertainBytes).theme,'black')
 assert.equal(await page.evaluate(()=>window.reader099Write.uncertain),1)
 assert.equal(await appearanceRaw('qa-reader-guest'),originalGuest)
 await shot('reader-099-uncertain-last-confirmed')
 await hit(button(htmlReader,'Reload appearance'))
 await page.waitForFunction(()=>document.querySelector('dialog[open]')?.classList.contains('theme-black'))
 assert.equal(await appearanceRaw(),uncertainBytes)
 assert.equal(await page.evaluate(()=>window.reader099Write.calls),2)
 await shot('reader-099-recovered-exact')
 check('Reader appearance checked write, uncertain no destructive rollback, explicit reload',{ownerTheme:'black',guestTheme:'light',writes:2})
 await shot('html-sanitized');await close(htmlReader)
 const beforeBad=await shelf();await choose(opener,'Duplicate.epub','application/epub+zip',duplicate)
 await page.getByRole('status').filter({hasText:'duplicate or unsafe entry path'}).waitFor()
 assert.equal(await page.locator('dialog[open]').count(),0);assert.deepEqual(await shelf(),beforeBad)
 await shot('duplicate-refused');check('Malformed duplicate archive refuses without shelf mutation')
 await choose(opener,'Broken Spine.epub','application/epub+zip',malformedSpine)
 await page.getByRole('status').filter({hasText:'reading spine contains a missing, external, or unsupported section'}).waitFor()
 assert.equal(await page.locator('dialog[open]').count(),0);assert.deepEqual(await shelf(),beforeBad)
 await shot('missing-required-spine-refused')
 await choose(opener,'Checksum Error.epub','application/epub+zip',tampered)
 await page.getByRole('status').filter({hasText:'ZIP payload checksum does not match'}).waitFor()
 assert.equal(await page.locator('dialog[open]').count(),0);assert.deepEqual(await shelf(),beforeBad)
 await shot('payload-checksum-refused');check('Malformed declared spine and altered ZIP checksum refused without unrelated section fallback')
 await choose(opener,'Authored EPUB.epub','application/epub+zip',epub)
 const e=dialog(epubTitle);await modal(e)
 assert.equal(await e.evaluate(el=>el.classList.contains('theme-black')),true)
 assert.equal(await appearanceRaw(),uncertainBytes)
 assert.equal(await page.evaluate(()=>window.reader099Write.calls),2)
 await e.getByRole('heading',{name:'Lantern chapter one',exact:true}).waitFor()
 const illustration=await pixel(e.getByRole('img',{name:'Authored blue plate',exact:true}),[47,104,153])
 assert.equal(await e.getByRole('img',{name:'Hidden embedded plate',exact:true}).count(),0)
 assert.equal(await e.getByRole('img',{name:'Escaping root plate',exact:true}).count(),0)
 assert.doesNotMatch(await e.innerText(),/Hidden (frame|object|form|SVG|audio|video)/)
 const epubKey=await saved('default','epub',epub)
 await shot('epub-safe-illustration');check('Real local EPUB raster bytes and guarded remote/escaping art',illustration)
 const content=e.getByRole('region',{name:'Reading content',exact:true})
 if(touch){
  // The actual touch gesture and the next discrete tap must not overlap.
  // On a compositor with kinetic scrolling, a tap can terminate the prior
  // fling instead of activating its button. Observe actual scrollend, never
  // manufacture a click or retry after a failed tap.
  report.touchNext={gesture:null,settled:null,before:null,after:null,final:null,events:[],failure:null}
  let navigationDeadline=0
  const remaining=()=>{const ms=navigationDeadline-Date.now();assert.ok(ms>0,'Original 10000 ms touch navigation window expired');return ms}
  // A real browser touch gesture, not scrollTop assignment, wheel emulation,
  // simulated DOM dispatch or keyboard navigation on a touch viewport.
  const handle=await content.elementHandle();assert.ok(handle)
  const gesture=await handle.evaluate(el=>{
   const r=el.getBoundingClientRect(),x=r.left+r.width/2,y0=r.top+r.height*.8,y1=r.top+r.height*.3
   if(!el.isConnected||!el.closest('dialog')?.matches(':modal')||!matchMedia('(pointer:coarse)').matches||
      !el.contains(document.elementFromPoint(x,y0))||!el.contains(document.elementFromPoint(x,y1))||
      y0-y1<48||el.scrollHeight-el.clientHeight-el.scrollTop<48)throw Error('Actual touch reading scroll area unavailable')
   const events=[],scrollEnds=[],controller=new AbortController()
   for(const type of ['touchstart','touchmove','touchend','touchcancel'])el.addEventListener(type,event=>events.push({
    type:event.type,trusted:event.isTrusted,owner:el.contains(event.target),at:performance.now()
   }),{passive:true,capture:true,signal:controller.signal})
   el.addEventListener('scrollend',event=>scrollEnds.push({
    trusted:event.isTrusted,owner:event.target===el,top:el.scrollTop,at:performance.now()
   }),{passive:true,signal:controller.signal})
   el.__reader258Touch={events,scrollEnds,controller}
   return {x,y0,y1,scrollTop:el.scrollTop,windowScroll:window.scrollY,scrollHeight:el.scrollHeight,clientHeight:el.clientHeight}
  })
  const session=await context.newCDPSession(page)
  try{
   await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:gesture.x,y:gesture.y0}]})
   for(let i=1;i<=6;i++){
    await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:gesture.x,y:gesture.y0+(gesture.y1-gesture.y0)*i/6}]})
    await page.waitForTimeout(16)
   }
   await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
   await page.waitForFunction(([el,before])=>el.isConnected&&el.scrollTop>before+8,[handle,gesture.scrollTop])
   const actual=await handle.evaluate(el=>({scrollTop:el.scrollTop,windowScroll:window.scrollY,events:el.__reader258Touch.events,
    current:el.isConnected&&el.closest('dialog')?.matches(':modal')}))
   report.touchNext.gesture={before:gesture,after:actual}
   assert.ok(actual.current&&actual.scrollTop>gesture.scrollTop+8)
   assert.equal(actual.windowScroll,gesture.windowScroll)
   assert.ok(actual.events.length>=2&&actual.events[0].type==='touchstart'&&actual.events.some(x=>x.type==='touchmove'))
   assert.ok(actual.events.every(x=>x.trusted&&x.owner)&&actual.events.at(-1)?.type==='touchend')
   await e.getByRole('heading',{name:'Lantern chapter one',exact:true}).waitFor()
   check('Actual trusted touchscreen scroll stays within the current reading region',{before:gesture,after:actual})
   await shot('epub-touch-scroll')
   // The existing 10-second navigation deadline is shared by settlement,
   // exact hit, one trusted tap and the expected heading; no added grace.
   navigationDeadline=Date.now()+10000
   const settledHandle=await page.waitForFunction(([el,before])=>{
    const audit=el.__reader258Touch
    const touchEnd=audit?.events.findLast(event=>event.type==='touchend')
    const end=audit?.scrollEnds.at(-1)
    return el.isConnected&&el.closest('dialog')?.matches(':modal')&&touchEnd?.trusted&&touchEnd.owner&&
     end?.trusted&&end.owner&&end.at>=touchEnd.at&&end.top===el.scrollTop&&el.scrollTop>before+8
      ?{end,touchEnd,scrollTop:el.scrollTop,windowScroll:scrollY}:false
   },[handle,gesture.scrollTop],{timeout:remaining()})
   const settled=await settledHandle.jsonValue();await settledHandle.dispose()
   report.touchNext.settled=settled
   assert.equal(settled.windowScroll,gesture.windowScroll)
  }catch(error){
   report.touchNext.failure=String(error)
   throw error
  }finally{
   report.touchNext.scrollEnds=await handle.evaluate(el=>el.__reader258Touch?.scrollEnds??[]).catch(()=>[])
   await session.detach()
   await handle.evaluate(el=>{el.__reader258Touch?.controller.abort();delete el.__reader258Touch})
   await handle.dispose()
  }
  const next=button(e,'Next section')
  const nextHandle=await next.elementHandle({timeout:remaining()});assert.ok(nextHandle)
  try{
   // An observer only: no dispatch, focus, scroll mutation or product helper.
   report.touchNext.before=await nextHandle.evaluate((target,key)=>{
    const owner=target.closest('dialog')
    if(!owner||!owner.matches(':modal')||!target.isConnected)throw Error('Current Reader Next owner missing')
    const events=[],controller=new AbortController()
    const label=el=>el?{tag:el.localName,label:el.getAttribute('aria-label')||el.getAttribute('title')||null}:null
    const read=()=>{
     const rect=target.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2
     const hit=document.elementFromPoint(x,y)
     return {owner:owner.isConnected&&owner.matches(':modal')&&target.closest('dialog')===owner,
      enabled:target.isConnected&&!target.disabled&&target.getAttribute('aria-disabled')!=='true',
      rect:{left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom,width:rect.width,height:rect.height},
      hit:!!hit&&target.contains(hit),hitTarget:label(hit),viewport:[innerWidth,innerHeight],
      active:label(document.activeElement),headings:[...owner.querySelectorAll('.book-reader-chapter-title')].map(el=>el.textContent.trim()),
      footer:owner.querySelector('.book-reader-page-info')?.textContent.trim(),
      progress:owner.querySelector('[role="progressbar"][aria-label="Reading progress"]')?.getAttribute('aria-valuenow'),
      savedChapter:JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')[key]?.chapterIndex??null,
      scrollTop:owner.querySelector('.book-reader-content-wrap')?.scrollTop??null,
      events:events.slice()}
    }
    for(const type of ['pointerdown','pointerup','pointercancel','touchstart','touchend','touchcancel','click']){
     document.addEventListener(type,event=>{
      if(events.length>=32)return
      const receipt={type:event.type,trusted:event.isTrusted,owned:event.composedPath().includes(target),
       pointerType:event.pointerType??null,target:label(event.target),active:label(document.activeElement),prevented:event.defaultPrevented}
      events.push(receipt)
      queueMicrotask(()=>{receipt.prevented=event.defaultPrevented})
     },{capture:true,passive:true,signal:controller.signal})
    }
    window.__reader258NextTap={read,dispose:()=>{controller.abort();delete window.__reader258NextTap}}
    return read()
   },epubKey)
   const before=report.touchNext.before
   assert.ok(before.owner&&before.enabled&&before.hit,'Reader Next is not the actual enabled hit target: '+JSON.stringify(before))
   assert.ok(before.rect.width>=44&&before.rect.height>=44&&before.rect.left>=-1&&before.rect.top>=-1&&before.rect.right<=width+1&&before.rect.bottom<=height+1,'Reader Next touch geometry: '+JSON.stringify(before))
   assert.deepEqual(before.headings,['Lantern chapter one'])
   assert.equal(before.savedChapter,0)
   await next.tap({timeout:remaining()})
   report.touchNext.after=await page.evaluate(()=>window.__reader258NextTap.read())
   const events=report.touchNext.after.events
   for(const type of ['pointerdown','pointerup','touchstart','touchend','click']){
    const matches=events.filter(event=>event.type===type)
    assert.ok(matches.length===1&&matches[0].trusted&&matches[0].owned,'Reader Next did not receive one exact trusted '+type+': '+JSON.stringify(events))
    if(type==='pointerdown'||type==='pointerup')assert.equal(matches[0].pointerType,'touch')
   }
   assert.ok(events.every(event=>!['pointercancel','touchcancel'].includes(event.type)),'Reader Next gesture was cancelled')
   await e.getByRole('heading',{name:'Lantern chapter two',exact:true}).waitFor({timeout:remaining()})
  }catch(error){
   report.touchNext.failure=String(error)
   throw error
  }finally{
   report.touchNext.final=await page.evaluate(()=>window.__reader258NextTap?.read()??null).catch(()=>null)
   report.touchNext.events=report.touchNext.final?.events??report.touchNext.after?.events??[]
   await page.evaluate(()=>window.__reader258NextTap?.dispose()).catch(()=>{})
   await nextHandle.dispose()
  }
  check('Actual independent settled touch Next hit, trusted click and exact chapter change',{touchNext:report.touchNext})
 }else{
  await content.focus();await page.keyboard.press('PageDown')
  await page.waitForFunction(()=>document.querySelector('.book-reader-content-wrap').scrollTop>0)
  await content.focus();await page.keyboard.press('ArrowRight')
  await e.getByRole('heading',{name:'Lantern chapter two',exact:true}).waitFor()
 }
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')[key]?.chapterIndex===1,epubKey)
 await shot('epub-page-two')
 // The selected navigation button disappears when Contents closes. A real
 // keyboard/pointer/touch selection must return focus to the reading region.
 const contentsToggle=button(e,'Contents (2)')
 await exactHitGeometry(contentsToggle,'Contents')
 await hit(contentsToggle)
 const toc=e.getByRole('region',{name:'Table of contents and bookmarks',exact:true})
 const search=toc.getByRole('searchbox',{name:'Search this book'})
 await search.fill('The first authored lantern passage.')
 const result=button(toc,'1. Lantern chapter one')
 await exactHitGeometry(result,'Search result')
 if(touch)await hit(result);else{await result.focus();await page.keyboard.press('Enter')}
 await e.getByRole('heading',{name:'Lantern chapter one',exact:true}).waitFor()
 await toc.waitFor({state:'hidden'})
 assert.equal(await content.evaluate(el=>document.activeElement===el),true,'Search result left keyboard focus outside reading surface')
 await page.keyboard.press('ArrowRight')
 await e.getByRole('heading',{name:'Lantern chapter two',exact:true}).waitFor()
 // Exercise actual stored bookmark navigation and deletion, not synthetic app state.
 await hit(button(e,'Bookmark'))
 await e.getByRole('status').filter({hasText:'Bookmarked Section 2'}).waitFor()
 await hit(button(e,'Previous section'))
 await e.getByRole('heading',{name:'Lantern chapter one',exact:true}).waitFor()
 await hit(contentsToggle)
 // Search state is retained while the panel is closed; clear user input before
 // inspecting the bookmark list so the bookmark and all chapter rows can coexist.
 await search.fill('')
 const bookmarkJump=toc.getByRole('button',{name:/^Section 2, paragraph [0-9]+: Lantern chapter two$/})
 await exactHitGeometry(bookmarkJump,'Bookmark jump')
 await hit(bookmarkJump)
 await e.getByRole('heading',{name:'Lantern chapter two',exact:true}).waitFor()
 assert.equal(await content.evaluate(el=>document.activeElement===el),true,'Bookmark jump left keyboard focus outside reading surface')
 await hit(contentsToggle)
 const remove=toc.getByRole('button',{name:/^Remove bookmark Section 2,/})
 await exactHitGeometry(remove,'Remove bookmark')
 await hit(remove)
 await remove.waitFor({state:'hidden'})
 assert.equal(await contentsToggle.evaluate(el=>document.activeElement===el),true,'Removing a bookmark lost focus')
 assert.equal(await contentsToggle.getAttribute('aria-expanded'),'true')
 await hit(contentsToggle)
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')[key]?.chapterIndex===1&&JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')[key]?.bookmarks.length===0,epubKey)
 await shot('epub-navigation-focus-restored')
 check('Actual search selection, keyboard next, saved bookmark jump/removal and focus restore')
 await close(e)
 // Direct actual reopen of exact bytes must retain this edition's progress.
 await choose(opener,'Renamed EPUB.epub','application/epub+zip',epub)
 const reopened=dialog(epubTitle);await reopened.getByRole('heading',{name:'Lantern chapter two',exact:true}).waitFor()
 const reopenRows=(await shelf()).filter(row=>row.id===epubKey);assert.equal(reopenRows.length,1)
 // While a replacement read is held, close the actual top-layer reader. Late completion must not publish another title.
 await page.evaluate(()=>window.reader258Hold.armed=true)
 await choose(button(reopened,'Open Local Book'),'Retire Me.txt','text/plain',late)
 await page.waitForFunction(()=>window.reader258Hold.waiting)
 await button(reopened,'Opening...').waitFor();assert.equal(await button(reopened,'Opening...').isDisabled(),true)
 await shot('replacement-opening');await close(reopened)
 await choose(opener,'Retire Me.txt','text/plain',next)
 const nextReader=dialog('Retire Me');await nextReader.getByText(next.toString(),{exact:true}).waitFor()
 const nextKey=await saved('default','txt',next)
 await page.evaluate(()=>window.reader258Hold.release())
 await page.waitForFunction(()=>window.reader258Hold.completed&&window.reader258Hold.digestCompleted)
 // Exact retired bytes reached the actual digest operation; allow its caller to settle.
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
 assert.equal(await nextReader.isVisible(),true);assert.equal(await nextReader.getByText(late.toString(),{exact:true}).count(),0)
 assert.ok(!(await shelf()).some(row=>row.id===edition('txt',late)))
 assert.equal((await progress())[edition('txt',late)],undefined)
 await shot('retired-read-not-published');check('Actual modal loading and cancel retires prior file result',{nextKey})
 await close(nextReader)
 await choose(opener,'Authored Comic.cbz','application/vnd.comicbook+zip',comic)
 const c=dialog(comicTitle);await modal(c);const comicKey=await saved('default','cbz',comic)
 await pixel(c.getByRole('img',{name:'Comic page 1 of 2',exact:true}),[24,85,160])
 await shot('comic-first');await hit(button(c,'Next page'));await pixel(c.getByRole('img',{name:'Comic page 2 of 2',exact:true}),[202,94,30])
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')[key]?.chapterIndex===1,comicKey)
 const comicProgress=(await progress())[comicKey]
 assert.equal(comicProgress.chapterIndex,1)
 await shot('comic-second');await close(c)
 // Reopen exact same actual local CBZ bytes and verify its saved page; no
 // synthetic storage write or approximate image is accepted as progress.
 await choose(opener,'Authored Comic.cbz','application/vnd.comicbook+zip',comic)
 const resumedComic=dialog(comicTitle);await resumedComic.waitFor()
 await pixel(resumedComic.getByRole('img',{name:'Comic page 2 of 2',exact:true}),[202,94,30])
 assert.equal(await saved('default','cbz',comic),comicKey)
 assert.equal((await progress())[comicKey].chapterIndex,1)
 assert.equal((await shelf()).filter(row=>row.id===comicKey).length,1)
 await shot('comic-resumed-exact-page');await close(resumedComic)
 check('Actual CBZ sorted decoded pages, accessible page labels, trusted navigation, exact edition progress and reopen',{comicKey,chapterIndex:comicProgress.chapterIndex})
 // A ZIP with one legitimate raster and one traversal entry must be refused
 // by actual production parser before shelf/progress publication. Keep prior
 // valid comic receipt; no test writes to user state.
 const comicShelfBefore=await shelf(),comicProgressBefore=await progress()
 const unsafeComicKey=edition('cbz',unsafeComic)
 await choose(opener,'Unsafe Comic.cbz','application/vnd.comicbook+zip',unsafeComic)
 await page.getByRole('status').filter({hasText:'duplicate or unsafe entry path'}).waitFor()
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
 assert.equal(await dialog('Unsafe Comic').count(),0)
 assert.deepEqual(await shelf(),comicShelfBefore);assert.deepEqual(await progress(),comicProgressBefore)
 assert.ok(!(await shelf()).some(row=>row.id===unsafeComicKey));assert.equal((await progress())[unsafeComicKey],undefined)
 assert.ok(await opener.isEnabled())
 await shot('comic-unsafe-path-refused')
 check('Actual unsafe CBZ archive traversal refusal keeps existing shelf/progress unchanged',{unsafeComicKey,priorComicKey:comicKey})
 await choose(opener,'Authored PDF.pdf','application/pdf',pdf)
 const p=dialog(pdfTitle);const pdfKey=await saved('default','pdf',pdf)
 const canvas=p.locator('.pdf-reader-page-canvas[data-rendered="true"]');await canvas.waitFor()
 // PDF controls are admitted only after the current raster/controls settle.
 await modal(p)
 assert.match(await canvas.getAttribute('aria-label'),/^PDF page 1 of /)
 assert.equal(await canvas.evaluate(el=>{const cx=el.getContext('2d');const bytes=cx.getImageData(0,0,el.width,el.height).data;return bytes.some((value,i)=>i%4!==3&&value<120)}),true,'Actual PDF ink must paint to canvas')
 await shot('pdf-first')
 const textRegion=p.getByRole('region',{name:'PDF page text',exact:true})
 const textDisclosure=textRegion.locator('summary')
 const pageText=textRegion.getByTestId('pdf-page-text')
 assert.equal(await canvas.getAttribute('aria-details'),await textRegion.getAttribute('id'))
 await hit(textDisclosure);await pageText.filter({hasText:'Authored PDF page one'}).waitFor()
 assert.equal((await pageText.textContent()).trim(),'Authored PDF page one')
 const firstPdfAx=await textRegion.ariaSnapshot()
 assert.match(firstPdfAx,/Authored PDF page one/)
 assert.doesNotMatch(firstPdfAx,/Authored PDF page two/)
 await pageText.scrollIntoViewIfNeeded();await shot('pdf-first-extracted-text')
 await hit(button(p,'Next PDF page'))
 await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 2 of '))
 await pageText.filter({hasText:'Authored PDF page two'}).waitFor()
 assert.equal((await pageText.textContent()).trim(),'Authored PDF page two')
 const secondPdfAx=await textRegion.ariaSnapshot()
 assert.match(secondPdfAx,/Authored PDF page two/)
 assert.doesNotMatch(secondPdfAx,/Authored PDF page one/)
 await pageText.scrollIntoViewIfNeeded();await shot('pdf-second-extracted-text')
 check('Actual PDF.js embedded text exposes the exact current rendered page in Chromium AX; not physical screen reader',{firstPdfAx,secondPdfAx})
 await hit(textDisclosure)
 await shot('pdf-second')
 // A PDF bookmark must focus the actual canvas, not the enclosing prose
 // region (its PDF shortcuts deliberately belong only to the canvas).
 await hit(button(p,'Bookmark'))
 await p.getByRole('status').filter({hasText:'Bookmarked Page 2'}).waitFor()
 await hit(button(p,'Previous PDF page'))
 await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 1 of '))
 const pdfBookmarks=button(p,'Bookmarks (1)')
 await exactHitGeometry(pdfBookmarks,'PDF bookmarks')
 await hit(pdfBookmarks)
 const pdfPanel=p.getByRole('region',{name:'PDF bookmarks',exact:true})
 const pdfJump=button(pdfPanel,'Page 2')
 await exactHitGeometry(pdfJump,'PDF bookmark jump')
 await hit(pdfJump)
 await pdfPanel.waitFor({state:'hidden'})
 await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 2 of '))
 assert.equal(await canvas.evaluate(el=>document.activeElement===el),true,'PDF bookmark jump did not restore exact canvas focus')
 assert.equal(await canvas.evaluate(el=>{const cx=el.getContext('2d');return cx.getImageData(0,0,el.width,el.height).data.some((value,i)=>i%4!==3&&value<120)}),true,'Current bookmark raster must contain actual PDF ink')
 await page.keyboard.press('ArrowLeft')
 await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 1 of '))
 await page.keyboard.press('ArrowRight')
 await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 2 of '))
 await shot('pdf-bookmark-focus-actual-raster')
 check('Actual PDF bookmark returns canvas focus, real ink and canvas-only keyboard navigation')
 // A real PDF page of vector art has no text. Never invent OCR or
 // retain another page's readable text to fill this accessibility gap.
 await page.keyboard.press('ArrowRight')
 await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 3 of '))
 assert.equal(await canvas.evaluate(el=>{const cx=el.getContext('2d');return cx.getImageData(0,0,el.width,el.height).data.some((value,i)=>i%4!==3&&value<120)}),true,'Non-text PDF page still paints actual authored vector ink')
 await textRegion.getByText('No embedded text was found on this page. It may be image-only; OCR is not available.',{exact:true}).waitFor()
 await hit(textDisclosure)
 assert.equal(await pageText.count(),0)
 const nonTextAx=await textRegion.ariaSnapshot()
 assert.match(nonTextAx,/No embedded text was found/)
 assert.doesNotMatch(nonTextAx,/Authored PDF page (one|two)/)
 await textRegion.scrollIntoViewIfNeeded();await shot('pdf-nontext-no-ocr')
 check('Actual non-text PDF page paints art but publishes no prior or invented reading text',{nonTextAx})
 await hit(textDisclosure)
 // The fourth page is a small authored vector PDF object declaring an
 // oversized raster viewport, not a decompression bomb. The actual renderer
 // must reject dimensions before canvas allocation and keep last confirmed
 // progress. Its previous bitmap and text must not masquerade as page four.
 // Reopen the exact previous text page and keep its disclosure visibly
 // expanded before going straight to the oversized page, so absence of
 // stale text cannot be explained by a closed disclosure.
 await hit(button(p,'Previous PDF page'))
 await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 2 of '))
 if(!await textDisclosure.evaluate(el=>el.closest('details').open))await hit(textDisclosure)
 await pageText.filter({hasText:'Authored PDF page two'}).waitFor()
 assert.equal((await pageText.textContent()).trim(),'Authored PDF page two')
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')[key]?.chapterIndex===1,pdfKey)
 const progressBeforeRenderFailure=await progress()
 const jump=p.getByRole('spinbutton',{name:'Jump to PDF page number',exact:true})
 await jump.fill('4');await hit(button(p,'Go to page'))
 await p.getByRole('alert').filter({hasText:'exceeds the safe raster size'}).waitFor()
 const failedCanvas=p.locator('.pdf-reader-page-canvas')
 assert.equal(await failedCanvas.getAttribute('data-rendered'),'false')
 assert.equal(await failedCanvas.getAttribute('aria-busy'),'false')
 assert.equal(await failedCanvas.evaluate(el=>el.getContext('2d').getImageData(0,0,el.width,el.height).data.every((value,i)=>i%4!==3||value===0)),true)
 if(!await textDisclosure.evaluate(el=>el.closest('details').open))await hit(textDisclosure)
 assert.equal(await textDisclosure.evaluate(el=>el.closest('details').open),true)
 await textRegion.getByText('Page text unavailable while this page cannot be rendered.',{exact:true}).waitFor()
 assert.equal(await pageText.count(),0)
 const failedAx=await textRegion.ariaSnapshot()
 assert.match(failedAx,/Page text unavailable while this page cannot be rendered/)
 assert.doesNotMatch(failedAx,/Authored PDF page (one|two)/)
 assert.deepEqual((await progress())[pdfKey],progressBeforeRenderFailure[pdfKey])
 await shot('pdf-oversized-raster-refused')
 await hit(button(p,'Previous PDF page'))
 await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 3 of '))
 assert.equal(await p.getByRole('alert').filter({hasText:'exceeds the safe raster size'}).count(),0)
 check('Actual oversized PDF raster refused before publication, previous pixels absent and current normal page recovers')
 await hit(button(p,'Previous PDF page'))
 await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 2 of '))
 await page.waitForFunction(key=>JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')[key]?.chapterIndex===1,pdfKey)
 const inlineShelf=await shelf(),inlineProgress=await progress()
 await choose(button(p,'Open Local Book'),'Inline Invalid.pdf','application/pdf',malformedPdf)
 await p.getByRole('alert').filter({hasText:'could not be decoded as a readable PDF document'}).waitFor()
 assert.equal(await p.getByRole('button',{name:'Open Local Book',exact:true}).isEnabled(),true)
 assert.equal(await canvas.getAttribute('data-rendered'),'true')
 assert.match(await canvas.getAttribute('aria-label'),/^PDF page 2 of /)
 assert.deepEqual(await shelf(),inlineShelf);assert.deepEqual(await progress(),inlineProgress)
 assert.equal(await p.getByText(/Opened "Inline Invalid"/).count(),0)
 check('Actual malformed replacement reports failure without retiring the current valid PDF or progress')
 await shot('inline-invalid-pdf-refused')
 await close(p)
 const beforeInvalid=await shelf();await choose(opener,'Invalid.pdf','application/pdf',Buffer.from('not a PDF'))
 await page.getByRole('status').filter({hasText:'missing %PDF- header'}).waitFor()
 assert.deepEqual(await shelf(),beforeInvalid);await shot('invalid-pdf-refused')
 // A syntactically present header is not decoder success. This actual PDF.js
 // structural refusal must happen before opening a modal, shelf/cache mutation
 // or success receipt. Retain prior exact shelf/progress bytes.
 const beforeBadPdf=await shelf(),beforeBadProgress=await progress()
 await choose(opener,'Decoder Invalid.pdf','application/pdf',malformedPdf)
 await page.getByRole('status').filter({hasText:'could not be decoded as a readable PDF document'}).waitFor()
 assert.equal(await page.locator('dialog:modal').count(),0)
 assert.deepEqual(await shelf(),beforeBadPdf);assert.deepEqual(await progress(),beforeBadProgress)
 assert.ok(!beforeBadPdf.some(row=>row.id===edition('pdf',malformedPdf)))
 assert.equal(await page.getByText('Opened "Decoder Invalid"',{exact:true}).count(),0)
 check('Actual PDF.js rejects a header-prefixed malformed document before shelf, progress or success publication',{edition:edition('pdf',malformedPdf)})
 await shot('decoder-invalid-pdf-refused')
 // Separate profile cannot see the owner's authored shelf/progress, and must create its own exact receipt.
 const ownerShelf=await shelf(),ownerProgress=await progress()
 assert.deepEqual(new Set(ownerShelf.map(row=>row.id)),new Set([htmlKey,epubKey,nextKey,comicKey,pdfKey]))
 // This hosted runner has an actual loopback-only network, not an injected navigator value.
 await page.waitForFunction(()=>navigator.onLine===false)
 const notice=page.locator('.offline-banner[role="alert"]'),profileButton=button(page,'Profile: Reader Owner')
 await notice.waitFor();await notice.scrollIntoViewIfNeeded();await profileButton.scrollIntoViewIfNeeded()
 const bannerRect=await notice.boundingBox(),profileRect=await profileButton.boundingBox(),dismissRect=await button(notice,'Dismiss offline notice').boundingBox()
 assert.ok(bannerRect&&profileRect&&dismissRect,'Offline notice and profile/dismiss controls must have actual geometry')
 assert.ok(bannerRect.y>=-1&&bannerRect.y+bannerRect.height<=profileRect.y+1,'Offline notice covers the profile control')
 assert.ok(dismissRect.width>=44&&dismissRect.height>=44,'Offline dismiss target must be at least 44 CSS pixels')
 assert.ok(await profileButton.evaluate(el=>{const box=el.getBoundingClientRect();return el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))}),'Actual profile midpoint is intercepted while offline notice is visible')
 await shot('offline-profile-before');check('Actual offline notice and profile hit geometry',{bannerRect,profileRect,dismissRect})
 await switchProfile('Owner','Guest');assert.equal(await notice.isVisible(),true);assert.equal(await page.evaluate(()=>navigator.onLine),false);assert.deepEqual(await shelf('qa-reader-guest'),[]);assert.deepEqual(await progress('qa-reader-guest'),{})
 assert.equal(await page.getByText(epubTitle,{exact:true}).count(),0)
 await choose(opener,'Authored EPUB.epub','application/epub+zip',epub)
 const guest=dialog(epubTitle);await guest.getByRole('heading',{name:'Lantern chapter one',exact:true}).waitFor()
 assert.equal(await guest.evaluate(el=>el.classList.contains('theme-light')),true)
 assert.equal(await appearanceRaw('qa-reader-guest'),originalGuest)
 assert.equal(await appearanceRaw(),uncertainBytes)
 await saved('qa-reader-guest','epub',epub)
 assert.deepEqual(await shelf(),ownerShelf);assert.deepEqual(await progress(),ownerProgress)
 await shot('guest-own-edition');await close(guest);await switchProfile('Guest','Owner')
 assert.equal(await appearanceRaw(),uncertainBytes)
 assert.equal(await appearanceRaw('qa-reader-guest'),originalGuest)
 assert.equal(await page.evaluate(()=>window.reader099Write.calls),2)
 check('Reader appearance persists across close/reopen and an actual owner/guest/owner transition, no incidental writes')
 assert.deepEqual(await shelf(),ownerShelf);assert.deepEqual(await progress(),ownerProgress)
 assert.equal(await notice.isVisible(),true);assert.equal(await page.evaluate(()=>navigator.onLine),false)
 await hit(button(notice,'Dismiss offline notice'));await notice.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>navigator.onLine),false)
 check('Offline notice remained visible during both profile switches and was separately dismissed by actual input')
 check('Separate actual profile receipts and exact edition identities',{ownerKeys:ownerShelf.map(row=>row.id),guestKeys:(await shelf('qa-reader-guest')).map(row=>row.id)})
 assert.equal(await page.evaluate(()=>window.reader258Executed===true),false)
 // Cold document reload, not an in-place appearance refresh or a process
 // restart. Keep the same browser storage/IDB, with no test reseeding.
 const beforeDocument=await page.evaluate(()=>({...window.reader258Document,peerCalls:window.reader099Write.peerCalls}))
 assert.equal(beforeDocument.seeded,true);assert.equal(beforeDocument.peerCalls,0)
 await page.reload({waitUntil:'domcontentloaded'})
 await opener.waitFor()
 const afterDocument=await page.evaluate(()=>window.reader258Document)
 assert.notEqual(afterDocument.id,beforeDocument.id,'Expected a fresh JavaScript document')
 assert.equal(afterDocument.seeded,false,'Cold document must not reseed fixture data')
 assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.active_profile.v1')),'default')
 assert.equal(await appearanceRaw(),uncertainBytes)
 assert.equal(await appearanceRaw('qa-reader-guest'),originalGuest)
 assert.deepEqual(await page.evaluate(()=>window.reader099Write),{armed:false,calls:0,peerCalls:0,uncertain:0})
 assert.equal(await page.evaluate(()=>navigator.onLine),false)
 const coldShelfBook=button(page,epubTitle+' (EPUB)')
 await coldShelfBook.evaluate(el=>window.__reader258ActualOpener=el)
 await hit(coldShelfBook)
 const coldReader=dialog(epubTitle)
 await coldReader.getByRole('heading',{name:'Lantern chapter two',exact:true}).waitFor()
 assert.equal(await coldReader.evaluate(el=>el.classList.contains('theme-black')),true)
 assert.equal((await shelf()).filter(row=>row.id===epubKey&&row.hasCachedFile&&!row.cachePending).length,1)
 assert.equal(await appearanceRaw(),uncertainBytes)
 assert.equal(await appearanceRaw('qa-reader-guest'),originalGuest)
 assert.deepEqual(await page.evaluate(()=>window.reader099Write),{armed:false,calls:0,peerCalls:0,uncertain:0})
 await shot('reader-099-cold-document-exact-cached-epub')
 await close(coldReader)
 assert.equal(await appearanceRaw(),uncertainBytes)
 assert.equal(await appearanceRaw('qa-reader-guest'),originalGuest)
 assert.deepEqual(await page.evaluate(()=>window.reader099Write),{armed:false,calls:0,peerCalls:0,uncertain:0})
 check('Cold browser document, no reseed, exact cached EPUB and owner/peer appearance bytes unchanged',{beforeDocument,afterDocument,ownerRawSha:sha(uncertainBytes),peerRawSha:sha(originalGuest),appearanceWrites:0,peerAppearanceWrites:0})
 assert.equal(await page.evaluate(()=>window.reader258Executed===true),false)
 assert.deepEqual(report.requests,[{url:origin+canary+'fixture-control',method:'GET'}],'Untrusted HTML/EPUB/PDF must not initiate any canary request')
 assert.deepEqual(report.outside,[],'No external requests allowed');assert.deepEqual(report.errors,[],'No uncaught browser errors')
 check('Canary positive control observed, hostile request count zero')
}catch(error){report.failure=String(error);if(page){try{await shot('failure')}catch{}}throw error}
finally{await browser?.close();await writeFile(path.join(out,'reader-258-'+width+'.json'),JSON.stringify(report,null,2)+'\n')}
