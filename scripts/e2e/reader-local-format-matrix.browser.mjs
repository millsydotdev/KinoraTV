#!/usr/bin/env node
// Opt-in actual Chromium acceptance for local Reader state. No native/provider claims.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { deflateSync } from 'node:zlib'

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

const title = 'Meridian Edition'
const author = 'Fixture Writer'
const epubName = title + '.epub'
const exact = (format, bytes) => format + ':v2:' + createHash('sha256').update(bytes).digest('hex')
// Put real scroll content on both sides of the search target, so the test can distinguish a
// paragraph jump from a chapter-only action even at the tallest viewport.
const prose = (tag, target) => Array.from({ length: 34 }, (_, index) => index === 12 ? target :
  tag + ' passage ' + (index + 1) + '. ' +
  'The crew sorted the charts, compared the written bearings and checked each note against the quiet crossing before recording it.')
const fixtures = {
  a: { opening:'Edition A begins at the harbour light.', target:'Aurora Transit belongs only to Edition A.' },
  b: { opening:'Edition B begins under a copper sky.', target:'Copper Equinox belongs only to Edition B.' },
}
function epub({ opening, target }) {
  const chapter = (name, paragraphs) => '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>'+name+
    '</title></head><body>'+paragraphs.map(text=>'<p>'+text+'</p>').join('')+'</body></html>'
  return zip([
    ['mimetype','application/epub+zip'],
    ['META-INF/container.xml','<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['EPUB/book.opf','<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book">urn:fixture:declared-same-edition</dc:identifier><dc:title>'+title+'</dc:title><dc:creator>'+author+'</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>'],
    ['EPUB/one.xhtml',chapter('Departure',[opening,'Charts lay flat along the rail.'])],
    ['EPUB/two.xhtml',chapter('Crossing',prose('Meridian',target))],
  ])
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

const a = epub(fixtures.a)
const b = epub(fixtures.b)
const comic = zip([['page-10.png',png(91,30,180)],['page-2.png',png(22,130,86)]])
const shortTextFixtures = [
  {format:'txt',name:'Local Reader TXT', opening:'TXT chapter opens at the watchtower.', target:'Halcyon TXT Passage', chapters:2},
  {format:'md',name:'Local Reader Markdown', opening:'Markdown chapter opens beside the lake.', target:'Halcyon Markdown Passage', chapters:2},
  {format:'html',name:'Local Reader HTML', opening:'HTML reading opens over the estuary.', target:'Halcyon HTML Passage', chapters:1},
].map(item=>{
  const body=item.format==='html' ? '<html><head><title>'+item.name+'</title></head><body><p>'+
    item.opening+'</p>'+prose('HTML',item.target).map(text=>'<p>'+text+'</p>').join('')+'</body></html>'
    : ['# Departure',item.opening,'# Crossing',...prose(item.format,item.target)].join('\n\n')
  return {...item,bytes:Buffer.from(body)}
})

if(process.env.KINORA_READER_FIXTURE==='epub-a') process.stdout.write(a)
else if(process.env.KINORA_READER_FIXTURE==='epub-b') process.stdout.write(b)
else if(process.env.KINORA_READER_FIXTURE==='cbz') process.stdout.write(comic)
else if (shortTextFixtures.some(item=>item.format===process.env.KINORA_READER_FIXTURE))
  process.stdout.write(shortTextFixtures.find(item=>item.format===process.env.KINORA_READER_FIXTURE).bytes)
else await run()

async function run() {
  await access(path.join(root,'dist/index.html')).catch(()=>{throw new Error('Run npm run build first')})
  if(evidence) await mkdir(evidence,{recursive:true})
  const { preview } = await import('vite')
  const { chromium } = await import(pathToFileURL(path.join(browserTools,'playwright-core/index.mjs')).href)
  const engine = process.env.KINORA_CHROMIUM ? null :
    (await import(pathToFileURL(path.join(browserTools,'@sparticuz/chromium/build/index.js')).href)).default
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
    for(const [w,h,touch] of [[1440,900,false],[390,844,true]]) {
      await replay(browser,'http://127.0.0.1:'+address.port,w,h,touch)
    }
  } finally {
    try { await browser?.close() } finally { await server.close() }
  }
}

async function replay(browser,origin,width,height,touch) {
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const errors=[]
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort())
  await context.addInitScript(()=>{
    if(sessionStorage.getItem('qa-local-reader-formats')) return
    sessionStorage.setItem('qa-local-reader-formats','1')
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([
      {id:'default',name:'Fixture Owner',avatarColor:'#0044aa',avatarIcon:'user',isKids:false,createdAt:1},
      {id:'book-guest',name:'Fixture Guest',avatarColor:'#008866',avatarIcon:'user',isKids:false,createdAt:2},
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    const seen=JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]})
    for(const id of ['default','book-guest']) localStorage.setItem('kinora.whats_new_seen.v2.'+id,seen)
  })
  try {
    const page=await context.newPage()
    page.setDefaultTimeout(12_000)
    page.on('pageerror',e=>errors.push(e.message))
    const action=locator=>touch?locator.tap():locator.click()
    const button=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
    const namedReader=name=>page.getByRole('dialog',{name:'Reading: '+name,exact:true})
    const importFile=async(filename,bytes)=>{
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),action(button('Open a local book'))])
      await chooser.setFiles({name:filename,mimeType:'application/octet-stream',buffer:bytes})
    }
    const close=async reader=>{await action(button('Close reader',reader));await reader.waitFor({state:'hidden'})}
    const scope=profile=>profile==='default'?'kinora.reading_progress.v1':'kinora.reading_progress.v1.'+profile
    const findExact=(bookId,profile='default')=>page.evaluate(({k,id})=>JSON.parse(localStorage.getItem(k)??'{}')[id],{k:scope(profile),id:bookId})
    const waitProgress=(bookId,expected,profile='default')=>page.waitForFunction(({k,id,expected})=>{
      const value=JSON.parse(localStorage.getItem(k)??'{}')[id]
      return value && Object.entries(expected).every(([key,expectedValue])=>value[key]===expectedValue)
    },{k:scope(profile),id:bookId,expected})
    const switchTo=async(from,to)=>{
      await action(button('Profile: Fixture '+from))
      await action(page.getByRole('menuitem',{name:'Fixture '+to,exact:true}))
      await button('Profile: Fixture '+to).waitFor()
    }
    const toc=reader=>button(/^Contents \(/,reader)
    const targetVisible=async(reader,text)=>{
      const paragraph=reader.getByText(text,{exact:true})
      await paragraph.waitFor()
      await page.waitForFunction(text=>{
        const area=document.querySelector('dialog[open] [aria-label="Reading content"]')
        const hit=[...(area?.querySelectorAll('[data-reader-paragraph-index]')||[])].find(node=>node.textContent===text)
        if(!hit||!area) return false
        const a=area.getBoundingClientRect(),p=hit.getBoundingClientRect()
        return p.top>=a.top-4&&p.top<=a.top+96&&p.bottom<=a.bottom
      },text)
    }
    const selectHit=async(reader,target,chapterName,assertMiss=false)=>{
      await action(toc(reader))
      const search=reader.getByRole('searchbox',{name:'Search this book'})
      if(assertMiss) {
        await search.fill('No fixture contains this absurd phrase')
        await reader.getByText('No matching sections in this book.',{exact:true}).waitFor()
      }
      await search.fill(target)
      await action(button(chapterName,reader))
      await targetVisible(reader,target)
    }

    await page.goto(origin+'/setup')
    await action(button('Set up later'))
    await page.waitForURL(origin+'/')
    await page.goto(origin+'/books')
    const aId=exact('epub',a),bId=exact('epub',b)
    assert.notEqual(aId,bId)
    await importFile(epubName,a)
    const reader=namedReader(title)
    await reader.getByText(fixtures.a.opening,{exact:true}).waitFor()
    await selectHit(reader,fixtures.a.target,'2. Crossing',true)
    await action(button('Bookmark',reader))
    await reader.getByRole('status').getByText(/Bookmarked Section 2, paragraph 13/).waitFor()
    await waitProgress(aId,{chapterIndex:1,paragraphIndex:12,totalChapters:2,percent:42})
    const marked=await findExact(aId)
    assert.equal(marked.bookmarks.length,1)
    assert.equal(marked.bookmarks[0].paragraphIndex,12)
    await close(reader)

    await importFile(epubName,b)
    await reader.getByText(fixtures.b.opening,{exact:true}).waitFor()
    await waitProgress(bId,{chapterIndex:0,paragraphIndex:0})
    await action(toc(reader))
    assert.equal(await button(/^Remove bookmark /,reader).count(),0)
    await close(reader)
    const editionLabels=await page.getByRole('button',{name:/Meridian Edition \(EPUB\).*Edition/}).allTextContents()
    assert.equal(editionLabels.length,2)
    assert.ok(editionLabels.some(label=>label.includes('Edition 1'))&&editionLabels.some(label=>label.includes('Edition 2')))

    // Use the supported exact edition route rather than relying on sort order or title.
    await page.goto(origin+'/books?open='+encodeURIComponent(aId))
    await targetVisible(reader,fixtures.a.target)
    await action(toc(reader))
    await button(/^Remove bookmark /,reader).waitFor()
    await close(reader)

    await switchTo('Owner','Guest')
    assert.equal(await page.getByRole('button',{name:/Meridian Edition \(EPUB\)/}).count(),0)
    assert.equal(await findExact(aId,'book-guest'),undefined)
    await importFile(epubName,a)
    await reader.getByText(fixtures.a.opening,{exact:true}).waitFor()
    await waitProgress(aId,{chapterIndex:0,paragraphIndex:0},'book-guest')
    await action(toc(reader))
    assert.equal(await button(/^Remove bookmark /,reader).count(),0)
    await close(reader)
    await switchTo('Guest','Owner')
    await page.goto(origin+'/books?open='+encodeURIComponent(aId))
    await targetVisible(reader,fixtures.a.target)
    assert.equal((await findExact(aId)).bookmarks.length,1)
    await close(reader)

    for(const item of shortTextFixtures) {
      const current=namedReader(item.name)
      const bookId=exact(item.format,item.bytes),chapterIndex=item.chapters-1,paragraphIndex=item.format==='html'?13:12
      await importFile(item.name+'.'+item.format,item.bytes)
      await current.getByText(item.opening,{exact:true}).waitFor()
      await selectHit(current,item.target,item.format==='html'?'1. '+item.name:'2. Crossing')
      await action(button('Bookmark',current))
      await waitProgress(bookId,{chapterIndex,paragraphIndex,totalChapters:item.chapters})
      assert.equal((await findExact(bookId)).bookmarks[0].paragraphIndex,paragraphIndex)
      await close(current)
      await page.goto(origin+'/books?open='+encodeURIComponent(bookId))
      await targetVisible(current,item.target)
      await close(current)
    }

    const comicId=exact('cbz',comic)
    const panel=namedReader('Harbour Comic')
    const pixel=async(label,expected)=>{
      const box=panel.getByRole('img',{name:label,exact:true})
      await box.waitFor()
      await box.evaluate(img=>img.decode())
      const actual=await box.evaluate(img=>{
        const c=document.createElement('canvas');c.width=c.height=1
        const ctx=c.getContext('2d');ctx.drawImage(img,0,0,1,1)
        return [...ctx.getImageData(0,0,1,1).data]
      })
      assert.deepEqual(actual,[...expected,255])
    }
    await importFile('Harbour Comic.cbz',comic)
    await pixel('Comic page 1 of 2',[22,130,86])
    await action(button('Pages (2)',panel))
    assert.equal(await panel.getByRole('searchbox',{name:'Search this book'}).count(),0,'Image-only comic must not advertise text search')
    await action(button('Page 2',panel))
    await pixel('Comic page 2 of 2',[91,30,180])
    await action(button('Bookmark',panel))
    await waitProgress(comicId,{chapterIndex:1,totalChapters:2,percent:100})
    assert.equal((await findExact(comicId)).bookmarks[0].chapterIndex,1)
    await close(panel)
    await page.goto(origin+'/books?open='+encodeURIComponent(comicId))
    await pixel('Comic page 2 of 2',[91,30,180])
    await action(button('Pages (2)',panel))
    await button(/^Remove bookmark /,panel).waitFor()
    assert.deepEqual(errors,[])
    if(evidence) await page.screenshot({path:path.join(evidence,'reader-local-format-matrix-'+width+'.png'),animations:'disabled'})
    console.log(width+'x'+height+': EPUB exact identity/profile, TXT/MD/HTML text positions and image-only CBZ page state passed.')
  } finally {
    await context.close()
  }
}
