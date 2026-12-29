// Native #258 Reader scope: authored local bytes, trusted WebDriver file/keyboard
// input, Linux WebKit top layer and backing computed accessibility role/label.
// No physical touchscreen, external provider, AT speech or packaged release claim.
import assert from 'node:assert/strict'
import {auditReaderFocus,installReaderFocusProbe,readReaderFocusProbe,disposeReaderFocusProbe} from '../e2e/fixtures/reader-focus-observer.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {deflateSync} from 'node:zlib'

export function computedRoleMatches(expected, actual, elementTag, explicitRole=null) {
 return actual===expected||(expected==='img'&&actual==='image'&&(elementTag==='IMG'||(elementTag==='CANVAS'&&explicitRole==='img')))
}

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
function crc32(data){
 let crc=-1
 for(const byte of data){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^(0xedb88320&-(crc&1))}
 return (crc^(-1))>>>0
}
function zip(entries){
 const local=[],central=[];let offset=0
 for(const [file,payload] of entries){
  const name=Buffer.from(file),bytes=Buffer.from(payload),crc=crc32(bytes)
  const h=Buffer.alloc(30)
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt32LE(crc,14)
  h.writeUInt32LE(bytes.length,18);h.writeUInt32LE(bytes.length,22);h.writeUInt16LE(name.length,26)
  local.push(h,name,bytes)
  const c=Buffer.alloc(46)
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16)
  c.writeUInt32LE(bytes.length,20);c.writeUInt32LE(bytes.length,24);c.writeUInt16LE(name.length,28);c.writeUInt32LE(offset,42)
  central.push(c,name);offset+=h.length+name.length+bytes.length
 }
 const table=Buffer.concat(central),end=Buffer.alloc(22)
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10)
 end.writeUInt32LE(table.length,12);end.writeUInt32LE(offset,16)
 return Buffer.concat([...local,table,end])
}
function plate(red=47,green=104,blue=153){
 const packet=(tag,value)=>{
  const bytes=Buffer.concat([Buffer.from(tag),value]),size=Buffer.alloc(4),crc=Buffer.alloc(4)
  size.writeUInt32BE(value.length);crc.writeUInt32BE(crc32(bytes))
  return Buffer.concat([size,bytes,crc])
 }
 const w=24,h=32,head=Buffer.alloc(13),pixels=Buffer.alloc((w*3+1)*h)
 head.writeUInt32BE(w);head.writeUInt32BE(h,4);head[8]=8;head[9]=2
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*(w*3+1)+1+x*3;pixels[i]=red;pixels[i+1]=green;pixels[i+2]=blue}
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),packet('IHDR',head),packet('IDAT',deflateSync(pixels)),packet('IEND',Buffer.alloc(0))])
}
const title='Native Reader Lanterns',pdfTitle='Native Reader PDF',chapter1='Native lantern chapter one',chapter2='Native lantern chapter two'
const firstProse='The first native lantern passage.',secondProse='The second native lantern passage.'
const canary='/reader-258-native-canary-'
const chapter=(heading,prose,extra='')=>'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>'+heading+'</title></head><body>'+extra+
 '<h1>'+heading+'</h1><p>'+prose+'</p>'+Array.from({length:48},(_,i)=>'<p>Native authored lantern passage '+(i+1)+'. A long reading region allows real keyboard scroll without inventing content.</p>').join('')+'</body></html>'
const epub=zip([
 ['mimetype','application/epub+zip'],
 ['META-INF/container.xml','<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
 ['EPUB/content.opf','<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" version="3.0" unique-identifier="b"><metadata><dc:title>'+title+'</dc:title><dc:creator>Fixture author</dc:creator><dc:identifier id="b">urn:fixture:native-reader-258</dc:identifier><dc:language>en</dc:language></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="plate" href="plate.png" media-type="image/png"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>'],
 ['EPUB/one.xhtml',chapter(chapter1,firstProse,'<script>window.reader258NativeExecuted=true</script><iframe src="http://127.0.0.1:18765'+canary+'frame">Hidden frame</iframe><object><p>Hidden object prose</p><img src="plate.png" alt="Hidden plate"/></object><svg><title>Hidden SVG prose</title></svg><img src="plate.png" alt="Native authored blue plate"/><img src="../../plate.png" alt="Escaping plate"/>')],
 ['EPUB/two.xhtml',chapter(chapter2,secondProse)],['EPUB/plate.png',plate()],['plate.png',plate(220,18,18)],
])
const duplicate=zip([['chapter.xhtml','<p>first duplicate</p>'],['chapter.xhtml','<p>second duplicate</p>']])
const invalidPdf=Buffer.from('%PDF-1.7\nNative authored invalid PDF structure, no valid pages.\n')
function pdfBytes(){
 const stream=label=>{const text='BT /F1 24 Tf 72 700 Td ('+label+') Tj ET';return '<< /Length '+Buffer.byteLength(text)+' >>\nstream\n'+text+'\nendstream'}
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /URI /URI (http://127.0.0.1:18765'+canary+'pdf) >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
  stream('Native authored PDF page one'),stream('Native authored PDF page two'),'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
 let pdf='%PDF-1.4\n';const offsets=[]
 for(const [i,obj] of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n'}
 const xref=Buffer.byteLength(pdf)
 pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'
 for(const offset of offsets)pdf+=String(offset).padStart(10,'0')+' 00000 n \n'
 pdf+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n'
 return Buffer.from(pdf)
}
const pdf=pdfBytes()
const opener='.books-hero button[data-tour="book-open"]',input='.books-hero input[type=file]'
const dialog='dialog.book-reader-overlay[open]',content=dialog+' .book-reader-content-wrap'
const closeButton=dialog+' button[aria-label="Close reader"]'
const paragraph=dialog+' .book-reader-chapter-title'
const canvas=dialog+' canvas.pdf-reader-page-canvas'
const textRegion=dialog+' section[aria-label="PDF page text"]'
const textSummary=textRegion+' summary'
const Q=JSON.stringify

export async function runReader258({app,FX,wd,S,go,until,js,jsAsync,pressKey,pressEscape,pointerClickSel,capture,wait,ok,note}){
 const root=fs.realpathSync(process.env.KINORA_SMOKE_DIR),data=path.join(root,'env-ci-reader-258','data','io.github.millsydotdev.kinora')
 assert.equal(fs.realpathSync(FX),path.join(root,'fx'))
 assert.equal(fs.realpathSync(data),data)
 const expected=process.env.GITHUB_SHA
 assert.match(expected,/^[0-9a-f]{40}$/)
 const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim()
 assert.equal(git('rev-parse','HEAD'),expected)
 assert.equal(git('status','--porcelain','--untracked-files=no'),'')
 const identity=await jsAsync("const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('app_info',{}).then(done).catch(()=>done(null))")
 assert.equal(identity?.commitHash,expected.slice(0,8));assert.equal(identity?.dataDir,data);assert.equal(identity?.profile,'debug');assert.equal(identity?.os,'linux')
 const binary=fs.realpathSync(app)
 assert.equal(binary,fs.realpathSync('src-tauri/target/debug/kinora'))
 const binarySHA=execFileSync('sha256sum',[binary],{encoding:'utf8'}).split(/\s+/)[0]
 const processes=[]
 for(const entry of fs.readdirSync('/proc')){
  if(!/^\d+$/.test(entry))continue
  try{
   const proc='/proc/'+entry
   if(fs.readFileSync(proc+'/comm','utf8').trim()!=='kinora'||fs.statSync(proc).uid!==process.getuid()||fs.readlinkSync(proc+'/exe')!==binary)continue
   const stat=fs.readFileSync(proc+'/stat','utf8')
   processes.push({pid:Number(entry),start:stat.slice(stat.lastIndexOf(')')+2).split(/\s+/)[19]})
  }catch(error){if(!['ENOENT','ESRCH'].includes(error?.code))throw error}
 }
 assert.equal(processes.length,1,'Exactly one actual selected native process required')
 const report={revision:expected,tree:git('rev-parse','HEAD^{tree}'),binarySHA,process:processes[0],scope:'Linux WebKit computed accessible roles/names, not AT speech or hardware',fixtures:{},accessibility:[],focusCycles:[],focusFailures:[],checks:[],shots:[],failure:null}
 const reportFile=path.join(root,'evidence','reader-258-native.json')
 const pass=(label,details={})=>{report.checks.push({label,...details});ok('reader258 '+label,true)}
 const shot=async name=>{const file=await capture('reader-258-'+name+'.png');report.shots.push({name:path.basename(file),sha256:sha(fs.readFileSync(file))})}
 const element=async selector=>{
  const result=await wd('POST',S+'/element',{using:'css selector',value:selector})
  const id=result['element-6066-11e4-a52e-4f735466cecf']??result.ELEMENT
  assert.ok(id,'Actual unique reader element missing: '+selector);return id
 }
 const semantics=async(selector,role,label)=>{
  assert.equal(await js('return document.querySelectorAll(arguments[0]).length',selector),1)
  const id=await element(selector),actual={selector,role:await wd('GET',S+'/element/'+id+'/computedrole'),label:await wd('GET',S+'/element/'+id+'/computedlabel')}
  const elementTag=await js('return document.querySelector(arguments[0])?.tagName??null',selector)
  const explicitRole=await js('return document.querySelector(arguments[0])?.getAttribute("role")??null',selector)
  const observed={...actual,elementTag,explicitRole};report.accessibility.push(observed)
  if(role!==null)assert.ok(computedRoleMatches(role,actual.role,elementTag,explicitRole),'Unexpected native computed role: '+JSON.stringify(observed))
  else assert.ok(typeof actual.role==='string'&&actual.role.length>0,'Native computed role unavailable: '+JSON.stringify(observed))
  if(Array.isArray(label))assert.ok(label.includes(actual.label),'Unexpected native computed label: '+JSON.stringify(actual))
  else assert.equal(actual.label,label)
  return actual
 }
 const shiftTab=()=>wd('POST',S+'/actions',{actions:[{type:'key',id:'keyboard',actions:[
  {type:'keyDown',value:'\uE008'},{type:'keyDown',value:'\uE004'},{type:'keyUp',value:'\uE004'},{type:'keyUp',value:'\uE008'}]}]})
 const active=selector=>js('return document.activeElement===document.querySelector(arguments[0])',selector)
 const tabTo=async selector=>{
  const target=await js('const e=document.querySelector(arguments[0]);if(!e)return null;const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {tag:e.tagName,label:e.getAttribute("aria-label")??e.textContent?.trim()??"",tabIndex:e.tabIndex,disabled:e.matches(":disabled"),display:s.display,visibility:s.visibility,rect:{width:r.width,height:r.height}}',selector)
  const tabStops=await js(`return [...document.querySelectorAll('*')].filter(e=>e.isConnected&&e.tabIndex>=0&&!e.matches(':disabled')&&!e.closest('[hidden],[inert]')&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden').length`)
  const limit=Math.max(64,tabStops+1)
  const initial=await js('const e=document.activeElement;return e instanceof Element?{tag:e.tagName,label:e.getAttribute("aria-label")??e.textContent?.trim()??"",tabIndex:e.tabIndex}:null')
  const tabOrder=[]
  if(await active(selector)){report.tabNavigation??=[];report.tabNavigation.push({selector,steps:0,tabStops,initial,target,tabOrder});return}
  for(let i=0;i<limit;i++){
   await pressKey('\uE004')
   const focus=await js('const e=document.activeElement,t=document.querySelector(arguments[0]);return {target:e===t,tag:e instanceof Element?e.tagName:null,id:e instanceof Element?(e.id||null):null,label:e instanceof Element?(e.getAttribute("aria-label")??e.textContent?.trim()??""):null,tabIndex:e instanceof HTMLElement?e.tabIndex:null}',selector)
   tabOrder.push(focus)
   if(focus.target){report.tabNavigation??=[];report.tabNavigation.push({selector,steps:i+1,tabStops,initial,target,tabOrder});return}
  }
  const final=await js('const e=document.activeElement;return e instanceof Element?{tag:e.tagName,label:e.getAttribute("aria-label")??e.textContent?.trim()??"",tabIndex:e.tabIndex}:null')
  report.focusFailures.push({kind:'tab-to-exact-element',selector,attempts:limit,tabStops,initial,target,final,tabOrder})
  assert.ok(await active(selector),'Trusted native Tab could not focus '+selector+' after '+limit+' attempts across '+tabStops+' visible enabled tab stops; '+JSON.stringify({initial,target,final}))
 }
 const modal=async(label,heading)=>{
  assert.ok(await until('document.querySelector('+Q(dialog)+')?.matches(":modal")&&document.querySelector('+Q(dialog)+')?.getAttribute("aria-label")==='+Q('Reading: '+label)))
  assert.ok(await active(content),'Initial native Reader focus did not enter the reading region')
  await semantics(dialog,'dialog','Reading: '+label)
  await semantics(content,'region','Reading content')
  await semantics(closeButton,'button','Close reader')
  if(heading)await semantics(paragraph,'heading',heading)
  const focus=await auditReaderFocus({
   assert,allowGtkShiftAlias:true,
   onFailure:details=>report.focusFailures.push({label,heading:heading??null,...details}),
   start:()=>js('return ('+installReaderFocusProbe.toString()+')(document.querySelector(arguments[0]))',dialog),
   read:()=>js('return ('+readReaderFocusProbe.toString()+')()'),
   dispose:()=>js('return ('+disposeReaderFocusProbe.toString()+')()'),
   step:shift=>shift?shiftTab():pressKey('\uE004'),
  })
  assert.equal(await active(content),true,'Native full cycles must return to the exact original reading region')
  report.focusCycles.push({label,heading:heading??null,...focus})
 }
 const fixture=(name,bytes,kind)=>{
  const file=path.join(FX,name);fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600})
  assert.equal(fs.realpathSync(file),file)
  const digest=sha(bytes);report.fixtures[name]={size:bytes.length,sha256:digest}
  return {file,name,size:bytes.length,digest,key:kind+':v2:'+digest}
 }
 const choose=async(item)=>{
  await tabTo(opener)
  assert.ok(await js('const actual=document.querySelector(arguments[0]);if(!actual?.isConnected||document.activeElement!==actual)return false;window.__reader258NativeLocalOpener=actual;return true',opener))
  assert.ok(await js('return window.__reader258NativeLocalOpener?.isConnected&&document.activeElement===window.__reader258NativeLocalOpener'))
  await js("window.__reader258NativeFile=null;const target=document.querySelector(arguments[0]);const listener=event=>{if(event.target!==target)return;document.removeEventListener('change',listener,true);const file=event.target.files?.[0];if(file){const receipt={trusted:event.isTrusted,name:file.name,size:file.size,digest:null};window.__reader258NativeFile=receipt;file.arrayBuffer().then(bytes=>crypto.subtle.digest('SHA-256',bytes)).then(bytes=>receipt.digest=[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('')).catch(()=>receipt.digest='refused')}};document.addEventListener('change',listener,true);return true",input)
  const id=await element(input)
  // Standard real WebDriver file input admission, not injected File/DataTransfer or a fake change.
  await wd('POST',S+'/element/'+id+'/value',{text:item.file,value:[...item.file]})
  const receipt=await until('window.__reader258NativeFile?.digest?window.__reader258NativeFile:null')
  assert.deepEqual(receipt,{trusted:true,name:item.name,size:item.size,digest:item.digest})
 }
 const shelf=()=>js("return JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default')??'[]')")
 const progress=()=>js("return JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')")
 const saved=async key=>{
  assert.ok(await until("JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default')??'[]').some(row=>row.id==="+Q(key)+"&&row.hasCachedFile&&!row.cachePending)"),'Exact current authored edition was not confirmed in the actual shelf')
 }
 const readChapter=async heading=>assert.ok(await until("document.querySelector("+Q(paragraph)+")?.innerText.trim()==="+Q(heading)))
 const closeEscape=async expectedOpener=>{
  await pressEscape()
  assert.ok(await until("!document.querySelector("+Q(dialog)+")&&!document.querySelector('dialog:modal')"))
  assert.ok(await until(expectedOpener),'Exact native opener focus was not restored')
 }
 try{
  const e=fixture('Native.Reader.258.epub',epub,'epub'),badArchive=fixture('Native.Reader.Duplicate.epub',duplicate,'epub')
  const p=fixture('Native Reader PDF.pdf',pdf,'pdf'),badPdf=fixture('Native Reader Invalid.pdf',invalidPdf,'pdf')
  const control=fixture('reader-258-native-control.txt',Buffer.from('Authored observer control.'),'txt')
  const checkServer=await fetch('http://127.0.0.1:18765/'+control.name,{redirect:'error'})
  assert.equal(checkServer.status,200);assert.equal(sha(Buffer.from(await checkServer.arrayBuffer())),control.digest)
  await go('/books')
  assert.ok(await until("location.pathname==='/books'&&document.querySelector("+Q(opener)+")&&!document.querySelector('.route-skeleton')"))
  assert.equal(await js("return localStorage.getItem('kinora.active_profile.v1')"),'default')
  assert.equal(await js("return JSON.parse(localStorage.getItem('kinora.profiles.v1')??'[]').some(row=>row.id==='default')"),true)
  assert.deepEqual(await shelf(),[]);assert.deepEqual(await progress(),{})
  pass('exact disposable native identity and authored fixture observer', {binarySHA,revision:expected})
  await choose(e);await modal(title,chapter1);await readChapter(chapter1);await saved(e.key)
  assert.equal(await js("const d=document.querySelector(arguments[0]);return d.innerText.includes(arguments[1])&&!/Hidden (frame|object|SVG)|Escaping plate/.test(d.innerText)&&!d.querySelector('iframe,object,embed,script,form,img[alt=\"Hidden plate\"],img[alt=\"Escaping plate\"]')&&!window.reader258NativeExecuted",dialog,firstProse),true)
  const illustration=dialog+' img[alt="Native authored blue plate"]'
  await semantics(illustration,'img','Native authored blue plate')
  const raster=await jsAsync("const done=arguments[arguments.length-1],im=document.querySelector(arguments[0]);if(!im)return done(null);im.decode().then(()=>{const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.drawImage(im,0,0,1,1);done({rgba:[...ctx.getImageData(0,0,1,1).data],width:im.naturalWidth,height:im.naturalHeight,local:im.src.startsWith('data:image/png;base64,')})}).catch(()=>done(null))",illustration)
  assert.deepEqual(raster,{rgba:[47,104,153,255],width:24,height:32,local:true})
  await shot('epub-top-layer');pass('real native EPUB safe prose/raster, modal confinement and computed accessibility',{raster})
  const scroll=await js('const e=document.querySelector(arguments[0]);return {top:e.scrollTop,height:e.clientHeight,total:e.scrollHeight,windowY:scrollY,focused:document.activeElement===e}',content)
  assert.ok(scroll.focused&&scroll.total-scroll.height-scroll.top>48)
  await js("window.__reader258Keys=[];const content=document.querySelector(arguments[0]);content.addEventListener('keydown',event=>window.__reader258Keys.push({key:event.key,trusted:event.isTrusted,owner:event.target===content}));return true",content)
  await pressKey('\uE00F')
  assert.ok(await until("document.querySelector("+Q(content)+")?.scrollTop>"+(scroll.top+8)))
  assert.equal(await js('return scrollY'),scroll.windowY)
  assert.equal(await active(content),true)
  await pressKey('\uE014');await readChapter(chapter2)
  assert.ok(await until("JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')["+Q(e.key)+"]?.chapterIndex===1"))
  const keys=await js('return window.__reader258Keys')
  assert.ok(keys.some(k=>k.key==='PageDown'&&k.trusted&&k.owner)&&keys.some(k=>k.key==='ArrowRight'&&k.trusted&&k.owner))
  await semantics(paragraph,'heading',chapter2);await shot('epub-keyboard-next');pass('native trusted reading scroll and chapter shortcut persist exact edition',{scroll,keys})
  await closeEscape('window.__reader258NativeLocalOpener?.isConnected&&document.activeElement===window.__reader258NativeLocalOpener')
  pass('native Escape closes top layer and restores actual local-file opener')
  // The real shelf button is a different opener; tag only its exact current identity in the observer.
  const shelfLabel=title+' (EPUB)'
  assert.ok(await js("const rows=[...document.querySelectorAll('.bookshelf-item button')].filter(b=>b.textContent.trim()===arguments[0]);if(rows.length!==1)return false;window.__reader258ShelfOpener=rows[0];return true",shelfLabel))
  const byText=await wd('POST',S+'/element',{using:'xpath',value:'//button[normalize-space(.)='+Q(shelfLabel)+']'})
  const shelfId=byText['element-6066-11e4-a52e-4f735466cecf']??byText.ELEMENT
  assert.equal(await wd('GET',S+'/element/'+shelfId+'/computedlabel'),shelfLabel)
  await wd('POST',S+'/element/'+shelfId+'/click',{})
  await modal(title,chapter2);await readChapter(chapter2)
  assert.equal((await shelf()).filter(row=>row.id===e.key).length,1)
  await closeEscape('document.activeElement===window.__reader258ShelfOpener&&window.__reader258ShelfOpener.isConnected')
  pass('native actual shelf reopen restores exact EPUB chapter and distinct shelf opener')
  const before=JSON.stringify({shelf:await shelf(),progress:await progress()})
  await choose(badArchive)
  assert.ok(await until("[...document.querySelectorAll('.books-hero [role=status]')].some(node=>node.textContent.includes('duplicate or unsafe entry path'))"))
  assert.equal(await js("return document.querySelectorAll('dialog:modal').length"),0)
  assert.equal(JSON.stringify({shelf:await shelf(),progress:await progress()}),before)
  await shot('archive-refused');pass('native malformed EPUB refuses without shelf/progress mutation')
  await choose(p);await saved(p.key)
  assert.ok(await until("document.querySelector("+Q(canvas+"[data-rendered=true]")+")?.getAttribute('aria-label')==="+Q('PDF page 1 of '+pdfTitle)))
  await modal(pdfTitle)
  const pdfPage=async(number,label)=>{
   assert.ok(await until("document.querySelector("+Q(canvas+"[data-rendered=true]")+")?.getAttribute('aria-label')==="+Q('PDF page '+number+' of '+pdfTitle)))
  await semantics(canvas,'img','PDF page '+number+' of '+pdfTitle)
   await semantics(textRegion,'region','PDF page text')
   const raster=await jsAsync("const done=arguments[arguments.length-1],c=document.querySelector(arguments[0]),region=document.querySelector(arguments[1]);if(!c||!region||c.dataset.rendered!=='true'||c.getAttribute('aria-details')!==region.id)return done(null);const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let opaqueDark=0,opaqueLight=0;for(let i=0;i<data.length;i+=4){if(data[i+3]!==255)continue;if(Math.max(data[i],data[i+1],data[i+2])<120)opaqueDark++;if(Math.min(data[i],data[i+1],data[i+2])>240)opaqueLight++}const width=c.width,height=c.height;crypto.subtle.digest('SHA-256',data).then(bytes=>done({width,height,opaqueDark,opaqueLight,sha256:[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('')})).catch(()=>done(null))",canvas,textRegion)
   assert.ok(raster&&raster.width>0&&raster.height>0&&raster.opaqueDark>0&&raster.opaqueLight>0,'Current PDF raster must contain opaque authored ink and opaque light background')
   assert.match(raster.sha256,/^[0-9a-f]{64}$/)
   if(!await js('return document.querySelector(arguments[0])?.closest("details")?.open',textSummary))await pointerClickSel(textSummary)
   assert.ok(await until("document.querySelector("+Q(textRegion+' [data-testid="pdf-page-text"]')+")?.innerText.trim()==="+Q(label)))
   await semantics(textRegion+' [data-testid="pdf-page-text"]','paragraph',['',label])
   await shot('pdf-page-'+number)
   return raster
  }
  const firstPdfRaster=await pdfPage(1,'Native authored PDF page one')
  await pointerClickSel(dialog+' button[aria-label="Next PDF page"]')
  const secondPdfRaster=await pdfPage(2,'Native authored PDF page two')
  assert.notEqual(firstPdfRaster.sha256,secondPdfRaster.sha256,'Distinct authored native PDF pages must paint different actual pixels')
  assert.ok(await until("JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')["+Q(p.key)+"]?.chapterIndex===1"))
  await closeEscape('window.__reader258NativeLocalOpener?.isConnected&&document.activeElement===window.__reader258NativeLocalOpener')
  pass('native PDF.js decoded raster, exact current embedded text and accessible labels',{firstPdfRaster,secondPdfRaster})
  const beforePdf=JSON.stringify({shelf:await shelf(),progress:await progress()})
  await choose(badPdf)
  assert.ok(await until("[...document.querySelectorAll('.books-hero [role=status]')].some(node=>node.textContent.includes('could not be decoded as a readable PDF document'))"))
  assert.equal(await js("return document.querySelectorAll('dialog:modal').length"),0)
  assert.equal(JSON.stringify({shelf:await shelf(),progress:await progress()}),beforePdf)
  // Only fixed authored route names, never raw requests/headers/credentials.
  const counts={control:0,frame:0,pdf:0,unexpectedCanary:0}
  for(const line of fs.readFileSync(path.join(root,'fixture.log'),'utf8').split('\n')){
   const row=line.split(' ')
   if(row[1]!=='GET'||!row[2])continue
   const pathname=row[2].split(/[?#]/,1)[0]
   if(pathname==='/'+control.name)counts.control++
   else if(pathname===canary+'frame')counts.frame++
   else if(pathname===canary+'pdf')counts.pdf++
   else if(pathname.startsWith(canary))counts.unexpectedCanary++
  }
  assert.equal(counts.control,1,'Fixture route observer did not see exactly its one positive control')
  assert.equal(counts.frame+counts.pdf+counts.unexpectedCanary,0,'Hostile EPUB/PDF authored canary reached the local fixture server')
  assert.equal(await js('return window.reader258NativeExecuted===true'),false)
  await shot('pdf-decoder-refused');pass('native malformed PDF and hostile local canaries refuse before publication',{counts})
 }catch(error){
  report.failure=String(error);try{await shot('failure')}catch{};throw error
 }finally{
  fs.writeFileSync(reportFile,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600})
 }
}
