#!/usr/bin/env node
// Actual local illustrated EPUB presentation. Requires built dist; no provider or installed-device claim.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { access, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { deflateSync } from 'node:zlib'

const ownership = process.env.KINORA_082_READER_OWNERSHIP === '1'
const shortReader=process.env.KINORA_207_SHORT_READER
if(shortReader)assert.ok(!ownership && ['baseline','candidate'].includes(shortReader))
const root = fileURLToPath(new URL('../../', import.meta.url))
const browserTools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR) : null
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


const title = 'A Study in Lanterns'
const imageAlt = 'Cobalt and amber proof plate'
const imageBytes = png(47, 104, 153)
const firstText = 'The first chapter opens with the blue lantern.'
const secondText = 'The next chapter begins with a line of lamps.'
const figureTail = 'The paragraph after the original lantern illustration.'
const chapter = (name, first, picture) => '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>'+name+
  '</title></head><body><p>'+first+'</p>'+ (picture ? '<img src="deflected.png" alt="'+imageAlt+'"/><p>'+figureTail+'</p>' : '')+
  Array.from({ length: 35 }, (_, i) => '<p>Observing light, sentence '+(i+1)+'. The crew recorded detail, checked the page, and compared it to the reading conditions for this chapter.</p>').join('')+
  '</body></html>'
const bytes = zip([
  ['mimetype','application/epub+zip'],
  ['META-INF/container.xml','<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
  ['EPUB/book.opf','<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book">urn:fixture:reader-257-presentation</dc:identifier><dc:title>'+title+'</dc:title><dc:creator>Fixture Illustrator</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="plate" href="deflected.png" media-type="image/png"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>'],
  ['EPUB/one.xhtml',chapter('Lanterns',firstText,true)],
  ['EPUB/two.xhtml',chapter('Lamps',secondText,false)],
  ['EPUB/deflected.png',imageBytes],
])
const bookKey = 'epub:v2:'+createHash('sha256').update(bytes).digest('hex')
if (process.env.KINORA_READER_FIXTURE==='illustrated-epub') process.stdout.write(bytes)
else await run()

async function run() {
  await access(path.join(root,'dist/index.html')).catch(()=>{throw new Error('Run npm run build first')})
  if(evidence) await mkdir(evidence,{recursive:true})
  const { preview } = await import('vite')
  const { chromium } = await import(pathToFileURL(path.join(browserTools,'playwright-core/index.mjs')).href)
  const packedEntry=path.join(browserTools,'@sparticuz/chromium/build')
  const legacyEntry=path.join(packedEntry,'index.js')
  const engine = process.env.KINORA_CHROMIUM ? null :
    (await import(pathToFileURL(await access(legacyEntry).then(()=>legacyEntry,()=>path.join(packedEntry,'esm/index.js'))).href)).default
  const server = await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
  let browser
  try {
    const address=server.httpServer.address()
    assert.ok(address?.address==='127.0.0.1')
    browser=await chromium.launch({
      executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath(),
      args:engine?.args.filter(arg=>arg!=='--single-process'),
      headless:true,
    })
    if(ownership || shortReader || process.env.KINORA_207_PDF_FIT_ROTATE==='1'){
      const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
      assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
      const served=await fetch('http://127.0.0.1:'+address.port+'/books')
      assert.equal(served.status,200)
      const index=Buffer.from(await served.arrayBuffer())
      assert.deepEqual(index,await readFile(path.join(root,'dist/index.html')))
      console.log(JSON.stringify({sha,indexSha256:createHash('sha256').update(index).digest('hex'),ownership,shortReader}))
    }
    for(const [w,h,touch] of [[1440,900,false],[390,844,true]]) {
      if((!shortReader || touch) && (!process.env.KINORA_082_READER_WIDTH || Number(process.env.KINORA_082_READER_WIDTH)===w))await replay(browser,'http://127.0.0.1:'+address.port,w,h,touch)
    }
  } finally {
    try { await browser?.close() } finally { await server.close() }
  }
}


function contrast(fg,bg) {
  const luminance = value => {
    const a=value.match(/\d+(?:\.\d+)?/g).map(Number)
    assert.ok(a.length===3 || (a.length===4 && a[3]===1), 'Expected ordinary opaque RGB: '+value)
    const l=a.slice(0,3).map(x=>x/255).map(x=>x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4)
    return l[0]*.2126+l[1]*.7152+l[2]*.0722
  }
  const [l,h]=[luminance(fg),luminance(bg)].sort((a,b)=>a-b)
  return (h+.05)/(l+.05)
}

async function replay(browser,origin,width,height,touch) {
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const errors=[]
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort())
  await context.addInitScript(ownership=>{
    if(sessionStorage.getItem('qa-257-reader-style')) return
    sessionStorage.setItem('qa-257-reader-style','1')
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',
      interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
    if(ownership){
      localStorage.setItem('kinora.version.v1','0.6.2')
      localStorage.setItem('kinora.profiles.v1',JSON.stringify([
       {id:'default',name:'Fixture Owner',avatarColor:'#0044aa',avatarIcon:'user',isKids:false,createdAt:1},
       {id:'p082-guest',name:'Fixture Guest',avatarColor:'#008866',avatarIcon:'user',isKids:false,createdAt:2},
      ]))
      localStorage.setItem('kinora.active_profile.v1','default')
      localStorage.setItem('kinora.onboarding.v2.p082-guest',localStorage.getItem('kinora.onboarding.v2'))
      localStorage.setItem('kinora.whats_new_seen.v2.p082-guest',localStorage.getItem('kinora.whats_new_seen.v2.default'))
    }
  },ownership)
  try {
    const page=await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('pageerror',e=>errors.push(e.message))
    const hit=loc=>touch?loc.tap():loc.click()
    const reader=page.getByRole('dialog',{name:'Reading: '+title,exact:true})
    const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
    const style=reader.getByRole('region',{name:'Reader appearance settings',exact:true})
    const scoped=(group,name)=>button(style.getByRole('group',{name:group,exact:true}),name)
    const size=()=>reader.locator('.book-reader-page').first().evaluate(node=>parseFloat(getComputedStyle(node).fontSize))
    const layout=()=>reader.evaluate(el=>{
      const wrap=el.querySelector('.book-reader-content-wrap')
      const first=wrap.querySelector('.book-reader-page')
      const p=first.querySelector('p')
      const f=getComputedStyle(first),c=getComputedStyle(el),s=getComputedStyle(wrap)
      return { background:c.backgroundColor, color:getComputedStyle(p).color,
        family:f.fontFamily,font:parseFloat(f.fontSize),line:parseFloat(f.lineHeight),measure:parseFloat(f.maxWidth),
        pageWidth:first.getBoundingClientRect().width,paddingX:parseFloat(s.paddingLeft),paddingY:parseFloat(s.paddingTop),
        windowWidth:document.documentElement.clientWidth,pageScrollWidth:document.documentElement.scrollWidth,
        wrapClientWidth:wrap.clientWidth,wrapScrollWidth:wrap.scrollWidth, chapterCount:wrap.querySelectorAll('.book-reader-page').length }
    })
    const checkedLayout=async()=>{
      const result=await layout()
      assert.ok(result.pageScrollWidth<=result.windowWidth+1,JSON.stringify(result))
      assert.ok(result.wrapScrollWidth<=result.wrapClientWidth+1,JSON.stringify(result))
      return result
    }
    const pixels=async()=>{
      const image=reader.getByRole('img',{name:imageAlt,exact:true})
      await image.scrollIntoViewIfNeeded()
      return image.evaluate(async (img,[first,next])=>{
        await img.decode()
        const canvas=document.createElement('canvas')
        canvas.width=1;canvas.height=1
        const ctx=canvas.getContext('2d')
        ctx.drawImage(img,0,0,1,1)
        const content=img.closest('.book-reader-content-wrap').getBoundingClientRect()
        const rect=img.getBoundingClientRect()
        const figure=img.closest('figure')
        return { size:[img.naturalWidth,img.naturalHeight],
          color:[...ctx.getImageData(0,0,1,1).data], boundedX:rect.left>=content.left && rect.right<=content.right+1,
          placement:figure.previousElementSibling.textContent===first && figure.nextElementSibling.textContent===next,
          embedded:img.src.startsWith('data:image/png;base64,') }
      },[firstText,figureTail])
    }
    const snapshot=async name=>{
      if(evidence) await page.screenshot({path:path.join(evidence,width+'-'+name+'.png'),animations:'disabled'})
    }

    if(ownership){
      const key=id=>'kinora.reader_prefs.v1.'+id
      const readPrefs=id=>page.evaluate(name=>localStorage.getItem(name),key(id))
      const switchProfile=async(from,to)=>{
        await hit(button(page,'Profile: Fixture '+from))
        await hit(page.getByRole('menuitem',{name:'Fixture '+to,exact:true}))
        await button(page,'Profile: Fixture '+to).waitFor()
      }
      const importBook=async()=>{
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),hit(button(page,'Open a local book'))])
        await chooser.setFiles({name:title+'.epub',mimeType:'application/epub+zip',buffer:bytes})
        await reader.getByRole('heading',{name:'Lanterns',exact:true}).waitFor()
      }
      const theme=mode=>reader.evaluate((el,mode)=>el.classList.contains('theme-'+mode),mode)
      const set=async(mode,measure,id)=>{
        await hit(button(reader,'Appearance'))
        await hit(button(style,mode+' theme'))
        await hit(scoped('Reading measure',measure))
        await page.waitForFunction(([name,theme,measure])=>{
          const value=JSON.parse(localStorage.getItem(name)??'{}')
          return value.theme===theme&&value.measure===measure
        },[key(id),mode,measure.toLowerCase()])
        assert.equal(await theme(mode),true)
      }
      const close=async()=>{await hit(button(reader,'Close reader'));await reader.waitFor({state:'hidden'})}
      await page.goto(origin+'/books')
      await importBook()
      await set('sepia','Wide','default')
      await snapshot('082-owner-sepia')
      const owner=await readPrefs('default')
      const guestBefore=await readPrefs('p082-guest')
      await close()
      await switchProfile('Owner','Guest')
      const guestStartup=await readPrefs('p082-guest')
      if(guestBefore===null) {
        const baseline=JSON.parse(guestStartup)
        assert.equal(baseline.theme,'dark')
        assert.equal(baseline.measure,'standard')
      } else assert.equal(guestStartup,guestBefore)
      await importBook()
      assert.equal(await theme('dark'),true,'Guest must not inherit the owner’s Sepia reader')
      await set('light','Narrow','p082-guest')
      await snapshot('082-guest-light')
      const guest=await readPrefs('p082-guest')
      assert.equal(await readPrefs('default'),owner)
      await close()
      await switchProfile('Guest','Owner')
      await page.reload()
      await page.goto(origin+'/books?open='+encodeURIComponent(bookKey))
      await reader.getByRole('heading',{name:'Lanterns',exact:true}).waitFor()
      assert.equal(await theme('sepia'),true)
      assert.equal((await checkedLayout()).measure,840)
      assert.equal(await readPrefs('default'),owner)
      assert.equal(await readPrefs('p082-guest'),guest)
      await snapshot('082-owner-restored')
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,touch,bookKey,owner:JSON.parse(owner),guest:JSON.parse(guest),isolatedAfterReload:true}))
      return
    }

    await page.goto(origin+'/books')
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),hit(button(page,'Open a local book'))])
    await chooser.setFiles({name:title+'.epub',mimeType:'application/epub+zip',buffer:bytes})
    await reader.getByRole('heading',{name:'Lanterns',exact:true}).waitFor()
    assert.equal(await reader.getByRole('heading',{name:'Lamps',exact:true}).count(),0,'Default paged flow must not render another chapter')
    assert.deepEqual(await pixels(),{size:[24,32],color:[47,104,153,255],boundedX:true,placement:true,embedded:true})

    await hit(button(reader,'Appearance'))
    const appearances=[]
    for(const theme of ['dark','sepia','black','light']) {
      await hit(button(style,theme+' theme'))
      const state=await checkedLayout()
      assert.ok(contrast(state.color,state.background)>=4.5,theme+': body text contrast')
      appearances.push({theme,bg:state.background,fg:state.color,contrast:contrast(state.color,state.background)})
    }
    assert.equal(new Set(appearances.map(x=>x.bg)).size,4)
    await hit(button(style,'sepia theme'))
    const measuredFonts=[]
    for(const name of ['Serif','Sans','Mono']) {
      await hit(button(style,name))
      measuredFonts.push((await checkedLayout()).family)
    }
    assert.equal(new Set(measuredFonts).size,3)
    const priorSize=await size()
    await hit(button(style,'A+'))
    await hit(button(style,'A+'))
    assert.equal(await size(),priorSize+4)
    await hit(button(style,'A-'))
    assert.equal(await size(),priorSize+2)
    const lines=[]
    for(const name of ['Compact','Normal','Spacious']) {
      await hit(button(style.locator('.book-setting-group').filter({ has: page.getByText('Spacing:',{exact:true}) }),name))
      lines.push((await checkedLayout()).line)
    }
    assert.ok(lines[0]<lines[1] && lines[1]<lines[2])
    const measures=[]
    for(const name of ['Narrow','Standard','Wide']) {
      await hit(scoped('Reading measure',name))
      const sample=await checkedLayout()
      measures.push([sample.measure,sample.pageWidth])
    }
    assert.deepEqual(measures.map(x=>x[0]),[560,680,840])
    if(width>=1440) assert.ok(measures[0][1]<measures[1][1] && measures[1][1]<measures[2][1])
    else assert.ok(measures.every(([,w])=>w<=width),'A wide logical measure must still respect the phone viewport')
    const margins=[]
    for(const name of ['Compact','Comfortable','Wide']) {
      await hit(scoped('Page margins',name))
      const sample=await checkedLayout()
      margins.push([sample.paddingX,sample.paddingY])
    }
    assert.ok(margins[0][1]<margins[1][1] && margins[1][1]<margins[2][1])
    await hit(scoped('Reading flow','Continuous'))
    await reader.getByRole('heading',{name:'Lamps',exact:true}).waitFor()
    assert.equal((await checkedLayout()).chapterCount,2)
    await hit(scoped('Reading flow','Paged'))
    assert.equal((await checkedLayout()).chapterCount,1)
    await hit(scoped('Reading flow','Continuous'))
    assert.equal((await checkedLayout()).chapterCount,2)
    await snapshot('appearance')
    if(shortReader){
      const originalSurface=await reader.locator('.book-reader-surface').elementHandle()
      const originalReader=await reader.elementHandle()
      const originalPrefs=await page.evaluate(()=>localStorage.getItem('kinora.reader_prefs.v1.default'))
      const content=reader.locator('.book-reader-content-wrap')
      const activeButton=scoped('Reading flow','Continuous')
      await activeButton.focus()
      const geometry=()=>reader.evaluate(dialog=>{
        const el=s=>dialog.querySelector(s)
        const box=s=>el(s).getBoundingClientRect().toJSON()
        const style=el('.book-reader-settings-bar')
        const scroll=getComputedStyle(style)
        const book=el('.book-reader-content-wrap')
        const bookStyle=getComputedStyle(book)
        const title=box('.book-reader-title-group')
        const tools=[...el('.book-reader-controls').querySelectorAll('button')].map(button=>{
          const r=button.getBoundingClientRect()
          const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
          return {width:r.width,height:r.height,x:r.x,y:r.y,right:r.right,bottom:r.bottom,hit:hit===button||button.contains(hit)}
        })
        return {title,tools,viewport:innerHeight,dialog:dialog.matches(':modal'),header:box('.book-reader-header'),
          content:box('.book-reader-content-wrap'),footer:box('.book-reader-footer'),settings:box('.book-reader-settings-bar'),
          contentInset:Number.parseFloat(bookStyle.paddingTop)+Number.parseFloat(bookStyle.paddingBottom),
          overflow:scroll.overflowY,behavior:scroll.overscrollBehaviorY,settingsHeight:style.clientHeight,
          settingsContents:style.scrollHeight,
          heldFocus:dialog.contains(document.activeElement),samePath:location.pathname}
      })
      const portrait=await geometry()
      await page.setViewportSize({width:667,height:375})
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      const landscape=await geometry()
      if(shortReader==='baseline'){
        assert.notEqual(landscape.overflow,'auto','Old toolbar did not own a compact scroller while reader was open')
        console.log(JSON.stringify({scope:'207-reader-short-height',shortReader,portrait,landscape}))
        await snapshot('207-short-reader-baseline')
        return
      }
      for(const [width,height] of [[667,375],[844,390],[980,440]]){
        await page.setViewportSize({width,height})
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
        const partition=await geometry()
        assert.equal(partition.dialog,true)
        assert.equal(partition.samePath,portrait.samePath)
        assert.equal(partition.heldFocus,true)
        assert.equal(partition.overflow,'auto')
        assert.equal(partition.behavior,'contain')
        assert.ok(partition.settings.height<=height*.28+1,JSON.stringify(partition))
        assert.ok(partition.content.height-partition.contentInset>=90,'Actual text keeps room beside settings '+JSON.stringify(partition))
        assert.ok(partition.settings.bottom<=partition.content.top+1 && partition.content.bottom<=partition.footer.top+1)
        assert.ok(partition.footer.bottom<=height+1)
        assert.equal(partition.tools.length,6,'All real reader toolbar actions remain available without a menu')
        assert.ok(partition.tools.every(tool=>tool.width>=44&&tool.height>=44&&tool.hit),
          'Landscape keeps every toolbar action reachable at touch size '+JSON.stringify(partition.tools))
        if(width===667){
          assert.ok(partition.tools.every(tool=>tool.y<partition.title.bottom&&tool.bottom>partition.title.top),
            'Purpose-built short landscape shares one title/toolbar row')
          assert.ok(partition.tools.every(tool=>tool.x>=partition.title.right-1),
            'Title never sits beneath toolbar controls')
          for(const name of ['Open Local Book','Contents (2)','Appearance','Enter fullscreen reader','Bookmark','Close reader']){
            assert.equal(await reader.locator('.book-reader-header').getByRole('button',{name,exact:true}).count(),1)
          }
        }
        assert.equal(await reader.evaluate((el,original)=>el===original,originalReader),true)
        assert.equal(await reader.locator('.book-reader-surface').evaluate((el,original)=>el===original,originalSurface),true)
        await activeButton.scrollIntoViewIfNeeded()
        assert.equal(await activeButton.evaluate(el=>{
         const r=el.getBoundingClientRect()
         const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
         return hit===el||el.contains(hit)
        }),true,'Reading-flow control is reachable inside the scroller')
        await hit(activeButton)
        assert.equal(await activeButton.getAttribute('aria-pressed'),'true')
        assert.equal(await content.locator('.book-reader-page').count(),2)
        await snapshot('207-short-reader-'+width)
        console.log(JSON.stringify({scope:'207-reader-short-height',shortReader,width,partition}))
      }
      assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.reader_prefs.v1.default')),originalPrefs,'Viewport changes do not write a different appearance')
      await page.setViewportSize({width:390,height:844})
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      assert.equal((await geometry()).overflow,portrait.overflow)
      assert.equal(await activeButton.evaluate(el=>el===document.activeElement),true,'Same real settings control retains focus after rotation')
      assert.deepEqual(errors,[])
    }
    await hit(button(reader,'Appearance'))

    // Test the real Fullscreen API through user input, not a fullscreen class or scripted request.
    await hit(button(reader,'Enter fullscreen reader'))
    await page.waitForFunction(()=>document.fullscreenElement?.classList.contains('book-reader-surface') && document.fullscreenElement.closest('dialog[open].book-reader-overlay')!=null)
    await button(reader,'Exit fullscreen reader').waitFor()
    assert.equal(await button(reader,'Exit fullscreen reader').getAttribute('aria-pressed'),'true')
    await snapshot('fullscreen')
    await hit(button(reader,'Exit fullscreen reader'))
    await page.waitForFunction(()=>document.fullscreenElement===null)
    await button(reader,'Enter fullscreen reader').waitFor()
    if(touch) {
      await page.setViewportSize({width:667,height:375})
      await checkedLayout()
      assert.deepEqual(await pixels(),{size:[24,32],color:[47,104,153,255],boundedX:true,placement:true,embedded:true})
      await snapshot('landscape')
    }

    const saved={theme:'sepia',fontFamily:'mono',fontSize:priorSize+2,lineHeight:2,measure:'wide',margins:'wide',readingMode:'continuous'}
    await page.waitForFunction(saved=>Object.entries(saved).every(([key,value])=>JSON.parse(localStorage.getItem('kinora.reader_prefs.v1.default')??'{}')[key]===value),saved)
    await hit(button(reader,'Close reader'))
    await reader.waitFor({state:'hidden'})
    await page.reload()
    // Actual stored book reopens cold through its normal Books deep link, never a mock reader prop.
    await page.goto(origin+'/books?open='+encodeURIComponent(bookKey))
    await reader.getByRole('heading',{name:'Lanterns',exact:true}).waitFor()
    const reopened=await checkedLayout()
    assert.equal(reopened.chapterCount,2)
    assert.equal(reopened.font,saved.fontSize)
    assert.equal(reopened.measure,840)
    assert.equal(reopened.background,appearances.find(x=>x.theme==='sepia').bg)
    assert.match(reopened.family,/monospace/i)
    assert.deepEqual(await pixels(),{size:[24,32],color:[47,104,153,255],boundedX:true,placement:true,embedded:true})

    await hit(button(reader,'Close reader'))
    await reader.waitFor({state:'hidden'})
    if(shortReader){
      console.log(JSON.stringify({scope:'207-reader-short-height',width,epubReopened:true,stillIllustrated:true,dialogClosed:true,pdfCoverage:false}))
      return
    }

    // Exercise PDF controls through the same modified Reader surface.
    if(touch&&process.env.KINORA_207_PDF_FIT_ROTATE==='1')await page.setViewportSize({width:390,height:844})
    const textStream = text => {
      const payload = 'BT /F1 36 Tf 70 650 Td ('+text+') Tj ET'
      return '<< /Length '+Buffer.byteLength(payload)+' >>\nstream\n'+payload+'\nendstream'
    }
    const objects=[
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
      textStream('Lantern page one'), textStream('Lantern page two'),
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]
    let pdf='%PDF-1.4\n'; const offsets=[]
    for (const [i,obj] of objects.entries()) {
      offsets.push(Buffer.byteLength(pdf))
      pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n'
    }
    const xref=Buffer.byteLength(pdf)
    pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'
    for(const offset of offsets) pdf+=String(offset).padStart(10,'0')+' 00000 n \n'
    pdf+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n'
    const [pdfChooser]=await Promise.all([page.waitForEvent('filechooser'),hit(button(page,'Open a local book'))])
    await pdfChooser.setFiles({name:'Lantern geometry.pdf',mimeType:'application/pdf',buffer:Buffer.from(pdf)})
    const controls=page.locator('[aria-label="PDF document controls"]')
    const canvas=page.locator('.pdf-reader-page-canvas[data-rendered="true"]')
    await canvas.waitFor()
    const dims=()=>canvas.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return {width:r.width,height:r.height,buffer:[el.width,el.height],viewport:document.documentElement.clientWidth,page:document.documentElement.scrollWidth}
    })
    const start=await dims()
    assert.ok(start.width>100&&start.height>100)
    await hit(button(controls,'Zoom in PDF'))
    await page.waitForFunction(width=>[...document.querySelectorAll('.pdf-reader-page-canvas[data-rendered="true"]')].some(el=>el.getBoundingClientRect().width>width+15),start.width)
    const zoomed=await dims()
    assert.ok(Math.abs((zoomed.width/zoomed.height)-(start.width/start.height))<0.03)
    assert.equal(zoomed.page,zoomed.viewport,'PDF panning remains in the Reader, not on the page')
    await hit(button(controls,'Next PDF page'))
    await page.getByRole('button',{name:'Go to page',exact:true}).waitFor()
    await canvas.filter({ visible:true }).waitFor()
    await page.waitForFunction(()=>document.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')?.getAttribute('aria-label')?.startsWith('PDF page 2 of'))
    await hit(button(controls,'Fit PDF to width'))
    await page.waitForFunction(()=>{
      const viewer=document.querySelector('[data-testid="pdf-canvas-viewer"]')
      const canvas=viewer?.querySelector('.pdf-reader-page-canvas[data-rendered="true"]')
      const fit=viewer?.querySelector('[aria-label="Fit PDF to width"][aria-pressed="true"]')
      if (!viewer || !canvas || !fit) return false
      const available=Math.floor(viewer.getBoundingClientRect().width)-24
      const expected=Math.floor(Math.max(306,Math.min(1530,available)))
      return Math.abs(canvas.getBoundingClientRect().width-expected)<=2
    })
    const fitted=await dims()
    assert.equal(fitted.page,fitted.viewport)
    if(touch&&process.env.KINORA_207_PDF_FIT_ROTATE==='1'){
      const original=page.viewportSize()
      const owner=await canvas.elementHandle()
      await canvas.focus() // browser focuses existing real PDF page, no fake control
      const widths=[]
      for(const size of [{width:844,height:390},original]){
        await page.setViewportSize(size)
        await page.waitForFunction(node=>{
          const v=node.closest('[data-testid="pdf-canvas-viewer"]')
          if(!v||!node.isConnected||node.dataset.rendered!=='true')return false
          const w=Math.floor(v.getBoundingClientRect().width)-24
          return Math.abs(node.getBoundingClientRect().width-Math.floor(Math.max(306,Math.min(1530,w))))<=2
        },owner)
        const appearance=await dims()
        assert.equal(appearance.page,appearance.viewport)
        assert.equal(await canvas.evaluate((el,before)=>el===before&&el===document.activeElement,owner),true)
        assert.match(await canvas.getAttribute('aria-label'),/^PDF page 2 of /)
        assert.equal(await controls.getByRole('button',{name:'Fit PDF to width',exact:true}).getAttribute('aria-pressed'),'true')
        widths.push({viewport:[size.width,size.height],width:appearance.width})
        await snapshot('207-pdf-fit-'+size.width)
      }
      assert.ok(widths[0].width>widths[1].width+20,'authored viewport change reaches actual fit geometry')
      console.log(JSON.stringify({scope:'207-real-pdf-fit-resize',widths,sameFocusedPage:true,nativeInset:false}))
    }
    await snapshot('pdf-fit')
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({width,touch,bookKey,appearances,measuredFonts,lines,measures,margins,reopened,
      decodedIllustration:true,correctPlacement:true,fullscreen:true,continuousVersusPaged:true,pdfZoomAndNavigation:true,saved}))
  } finally { await context.close() }
}
