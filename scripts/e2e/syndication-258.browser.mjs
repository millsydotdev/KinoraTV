// Exact compiled browser syndication acceptance; authored XML through the existing native IPC boundary.
// No mocked DOMParser, product parser, extracted values, network provider, or native-shell claim.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'

const root=path.resolve(process.env.KINORA_VISUAL_ROOT)
assert.equal(process.cwd(),root)
const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
const head=git(['rev-parse','HEAD']),tree=git(['rev-parse','HEAD^{tree}'])
assert.match(head,/^[0-9a-f]{40}$/)
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
assert.equal(git(['status','--porcelain','--untracked-files=no']),'')
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const evidence=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(evidence,{recursive:true})
const manifestBytes=await readFile(process.env.KINORA_258_SYNDICATION_DIST_MANIFEST)
const manifest=new Map()
for(const line of manifestBytes.toString('utf8').trimEnd().split('\n')){
 const m=/^([0-9a-f]{64})  (dist\/.+)$/.exec(line)
 assert.ok(m&&!manifest.has(m[2]),'Malformed or duplicate workflow dist manifest path')
 manifest.set(m[2],m[1])
}
const index=await readFile('dist/index.html')
assert.equal(sha(index),manifest.get('dist/index.html'))
const version=JSON.parse(await readFile('package.json','utf8')).version
assert.ok(process.env.PW_REQUIRE&&process.env.KINORA_CHROMIUM)
const {chromium}=createRequire(process.env.PW_REQUIRE)('playwright-core')

const fixture='https://authored-syndication-258.invalid'
const urls={opds:fixture+'/catalogue.xml',rss:fixture+'/feed.rss',atom:fixture+'/feed.atom'}
const cdata=(raw)=>'<![CDATA['+raw+']]>'
const html=(prefix)=>'<p>'+prefix+' first</p><script>/* Hidden '+prefix+' script */ window.syndication258Executed=true;</script><object>Hidden '+prefix+' object</object><p>'+prefix+' second</p>'
const atomXhtml=(prefix)=>'<div xmlns="http://www.w3.org/1999/xhtml"><p>'+prefix+' '+cdata('<literal>')+' first</p><iframe>Hidden '+prefix+' frame</iframe><foreign xmlns="urn:foreign">Hidden '+prefix+' foreign</foreign><p>'+prefix+' second</p></div>'
const opdsEntry=(id,title,construct)=>'<entry><id>urn:syndication:'+id+'</id><title>'+title+'</title>'+construct+'<link rel="http://opds-spec.org/acquisition/open-access" href="'+fixture+'/'+id+'.txt" type="text/plain"/></entry>'
const opds='<feed xmlns="http://www.w3.org/2005/Atom"><id>urn:syndication:catalogue</id><title>Authored CDATA catalogue</title>'+
 opdsEntry('html','HTML CDATA volume','<summary type="html">'+cdata(html('Catalogue HTML'))+'</summary>')+
 opdsEntry('xhtml','XHTML CDATA volume','<summary type="xhtml">'+atomXhtml('Catalogue XHTML')+'</summary>')+'</feed>'
const podcastEntry=(kind,id,title,construct)=>kind==='rss'
 ? '<item><guid>'+id+'</guid><title>'+title+'</title>'+construct+'<enclosure url="'+fixture+'/'+id+'.mp3" type="audio/mpeg"/></item>'
 : '<entry><id>urn:syndication:'+id+'</id><title>'+title+'</title>'+construct+'<link rel="enclosure" href="'+fixture+'/'+id+'.mp3" type="audio/mpeg"/></entry>'
const rss='<rss xmlns:content="http://purl.org/rss/1.0/modules/content/" version="2.0"><channel><title>Authored CDATA RSS</title><description>'+cdata(html('RSS show'))+'</description>'+
 podcastEntry('rss','rss-html','RSS HTML CDATA','<content:encoded>'+cdata(html('RSS episode'))+'</content:encoded>')+
 podcastEntry('rss','rss-mixed','RSS mixed CDATA','<description><p>RSS mixed first</p>'+cdata('<script>/* Hidden RSS mixed')+'<!-- ignored --><foreign xmlns="urn:foreign">Hidden RSS mixed foreign</foreign>'+cdata(' script */ window.syndication258Executed=true;</script><p>RSS encoded middle</p>')+'<p>RSS mixed second</p></description>')+'</channel></rss>'
const atom='<feed xmlns="http://www.w3.org/2005/Atom"><title>Authored CDATA Atom</title><subtitle type="html">'+cdata(html('Atom show'))+'</subtitle>'+
 podcastEntry('atom','atom-html','Atom HTML CDATA','<summary type="html">'+cdata(html('Atom episode'))+'</summary>')+
 podcastEntry('atom','atom-xhtml','Atom XHTML CDATA','<summary type="xhtml">'+atomXhtml('Atom XHTML')+'</summary>')+'</feed>'
const fixtures={opds,rss,atom}
const report={head,tree,index:sha(index),manifest:sha(manifestBytes),browser:null,fixtureSha256:Object.fromEntries(Object.entries(fixtures).map(([k,v])=>[k,sha(v)])),
 scope:'actual compiled Chromium product UI and source admission with authored bridge feed bytes; not native shell/network provider',runs:[],failure:null}
let browser
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.KINORA_CHROMIUM,chromiumSandbox:true})
 report.browser=browser.version()
 for(const kind of ['opds','rss','atom']){
  const width=kind==='atom'?390:1440,height=width===390?844:900
  const context=await browser.newContext({viewport:{width,height},hasTouch:width===390,serviceWorkers:'block',reducedMotion:'reduce'})
  const responses=[],fontResources=[],assetChecks=[],errors=[],blocked=[]
  const run={kind,width,renderer:null,assets:{},fontAssets:{},requests:[],checks:[],visibleGlyphs:[]}
  report.runs.push(run)
  try{
   await context.route('**/*',route=>{
    const url=route.request().url()
    if(url.startsWith('data:')||url.startsWith('blob:'+origin+'/')||new URL(url).origin===origin)return route.continue()
    blocked.push(new URL(url).hostname);return route.abort()
   })
   await context.addInitScript(({version,url,xml,kind})=>{
    if(location.hostname!=='127.0.0.1')return
    const seed=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
    localStorage.setItem('kinora.version.v1',version)
    seed('kinora.profiles.v1',[{id:'default',name:'Syndication Owner',avatarColor:'#335775',avatarIcon:'user',isKids:false,createdAt:1}])
    localStorage.setItem('kinora.active_profile.v1','default')
    seed('kinora.prefs.v2',{demoMode:false,soundFeedback:false,contextualGuidance:false})
    seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['books','podcasts'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    seed('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    if(kind==='opds')seed('kinora.opds.catalogs.v1',[{id:'authored-258',name:'Authored CDATA catalogue',url,isDefault:false}])
    window.syndication258={requests:[],wrong:[]}
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
     async invoke(cmd,args={}){
      if(cmd==='app_info')return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
      if(cmd==='get_platform_mode')return{mode:'standalone',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
      if(cmd==='load_sources')return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
      if(['get_local_libraries','get_downloads','dvr_get_recordings','dvr_get_rules'].includes(cmd))return[]
      if(cmd==='load_podcast_profile')return sessionStorage.getItem('syndication258.vault:'+args.profileId)
      if(cmd==='save_podcast_profile'){if(args.profileId!=='default')window.syndication258.wrong.push(cmd);sessionStorage.setItem('syndication258.vault:'+args.profileId,args.data);return null}
      if(cmd==='fetch_feed_xml'&&args.url===url){window.syndication258.requests.push(url);return xml}
      if(cmd==='fetch_artwork')return{artwork:null,failure:null}
      if(['fetch_feed_xml','open_stream','start_download'].includes(cmd)){window.syndication258.wrong.push(cmd);throw {code:'blocked',message:'No other authored route or playback admitted'}}
      return null
     }}
   },{version,url:urls[kind],xml:fixtures[kind],kind})
   const page=await context.newPage()
   page.setDefaultTimeout(8000)
   page.on('pageerror',error=>errors.push(error.message))
   page.on('response',response=>{
    const req=response.request(),url=new URL(response.url())
    if(url.origin!==origin||!['script','stylesheet','document','font'].includes(req.resourceType()))return
    const key=req.resourceType()==='document'?'dist/index.html':'dist/'+decodeURIComponent(url.pathname).slice(1)
    responses.push(key)
    if(req.resourceType()==='font')fontResources.push(key)
    assetChecks.push((async()=>{assert.equal(response.status(),200);const locked=manifest.get(key);assert.ok(locked,'Missing compiled resource '+key);const actual=sha(await response.body());assert.equal(actual,locked);run.assets[key]=actual})().then(()=>null,error=>String(error)))
   })
   await page.goto(origin+(kind==='opds'?'/books':'/sources/add?kind=podcast'))
   // The standard renderer must expose genuine CDATA nodes and usable glyphs;
   // this is qualification only, not a substitute for the product checks below.
   run.renderer=await page.evaluate(async()=>{
    const doc=new DOMParser().parseFromString('<fixture><![CDATA[<literal>]]></fixture>','application/xml')
    const fonts=await document.fonts.load('700 24px "Hanken Grotesk Variable"','Authored CDATA')
    const canvas=document.createElement('canvas').getContext('2d')
    canvas.font='700 24px "Hanken Grotesk Variable"'
    const glyph=canvas.measureText('Authored CDATA')
    return {nodeType:doc.documentElement.firstChild?.nodeType,text:doc.documentElement.textContent,fonts:fonts.map(f=>({status:f.status,family:f.family})),width:glyph.width,ascent:glyph.actualBoundingBoxAscent}
   })
   assert.equal(run.renderer.nodeType,4)
   assert.equal(run.renderer.text,'<literal>')
   assert.ok(run.renderer.fonts.length&&run.renderer.fonts.every(f=>f.status==='loaded'&&f.family.includes('Hanken Grotesk Variable'))&&run.renderer.width>0&&run.renderer.ascent>0,'Unqualified real browser renderer')
   const click=loc=>width===390?loc.tap():loc.click()
   const exact=async(scope,selector,value)=>{
    const node=scope.locator(selector)
    assert.equal(await node.count(),1)
    await node.waitFor({state:'visible'})
    // The existing card design clamps summary previews to two lines. Prove
    // all source prose survives as plain DOM text and at least one actual
    // line intersects the visible clipped card; do not claim every character
    // is simultaneously painted when the preview deliberately truncates it.
    assert.equal(await node.textContent(),value)
    assert.equal(await node.locator('*').count(),0,'Summary must remain text, not rendered markup')
    await node.scrollIntoViewIfNeeded()
    const glyph=await node.evaluate(el=>{
     let left=0,top=0,right=innerWidth,bottom=innerHeight
     for(let ancestor=el;ancestor;ancestor=ancestor.parentElement){
      const style=getComputedStyle(ancestor),box=ancestor.getBoundingClientRect()
      if(style.display==='none'||style.visibility!=='visible'||Number(style.opacity)<=0||ancestor.inert||ancestor.getAttribute('aria-hidden')==='true')return null
      if(ancestor===el||style.overflowX!=='visible'){left=Math.max(left,box.left);right=Math.min(right,box.right)}
      if(ancestor===el||style.overflowY!=='visible'){top=Math.max(top,box.top);bottom=Math.min(bottom,box.bottom)}
     }
     const range=document.createRange();range.selectNodeContents(el)
     const rects=[...range.getClientRects()].map(box=>({width:Math.min(box.right,right)-Math.max(box.left,left),height:Math.min(box.bottom,bottom)-Math.max(box.top,top)}))
     const visible=rects.filter(rect=>rect.width>0&&rect.height>0)
     return visible.length?{visibleTextRects:visible.length,maxVisibleWidth:Math.max(...visible.map(rect=>rect.width)),maxVisibleHeight:Math.max(...visible.map(rect=>rect.height)),lineClamp:getComputedStyle(el).webkitLineClamp}:null
    })
    assert.ok(glyph,'Summary must expose a positive visible glyph region in its clipped card')
    run.checks.push(value)
    run.visibleGlyphs.push({summary:value,...glyph,scope:'positive visible text region; complete untruncated text asserted in DOM only'})
   }
   if(kind==='opds'){
    const before=await page.evaluate(()=>({now:Date.now(),catalogues:JSON.parse(localStorage.getItem('kinora.opds.catalogs.v1')),profile:localStorage.getItem('kinora.active_profile.v1')}))
    assert.deepEqual(before.catalogues,[{id:'authored-258',name:'Authored CDATA catalogue',url:urls.opds,isDefault:false}])
    assert.equal(before.profile,'default')
    await click(page.getByRole('button',{name:'Browse OPDS Catalogues',exact:true}))
    const dialog=page.getByRole('dialog',{name:'Authored CDATA catalogue',exact:true})
    await dialog.getByRole('heading',{name:'XHTML CDATA volume',exact:true}).waitFor()
    assert.equal(await dialog.locator('.opds-book-card').count(),2)
    const after=await page.evaluate(()=>({now:Date.now(),catalogues:JSON.parse(localStorage.getItem('kinora.opds.catalogs.v1')),profile:localStorage.getItem('kinora.active_profile.v1')}))
    assert.equal(after.catalogues.length,1)
    const {lastValidatedAt,...catalogue}=after.catalogues[0]
    assert.deepEqual(catalogue,before.catalogues[0])
    assert.equal(after.profile,'default')
    assert.ok(Number.isFinite(lastValidatedAt)&&lastValidatedAt>=before.now&&lastValidatedAt<=after.now,'Exact custom catalogue must persist actual verified status')
    run.catalogueReceipt={id:catalogue.id,url:catalogue.url,profile:after.profile,lastValidatedAt}
    for(const [title,value] of [['HTML CDATA volume','Catalogue HTML first Catalogue HTML second'],['XHTML CDATA volume','Catalogue XHTML <literal> first Catalogue XHTML second']]){
     const card=dialog.locator('article').filter({has:page.getByRole('heading',{name:title,exact:true})})
     await exact(card,'.opds-book-summary',value)
    }
   }else{
    const title=kind==='rss'?'Authored CDATA RSS':'Authored CDATA Atom'
    const expected=kind==='rss'?['RSS episode first RSS episode second','RSS mixed first RSS encoded middle RSS mixed second']:['Atom episode first Atom episode second','Atom XHTML <literal> first Atom XHTML second']
    const names=kind==='rss'?['RSS HTML CDATA','RSS mixed CDATA']:['Atom HTML CDATA','Atom XHTML CDATA']
    await page.getByLabel('RSS Feed URL').fill(urls[kind])
    await click(page.getByRole('button',{name:'Validate & Review',exact:true}))
    await page.getByRole('heading',{name:title,exact:true}).waitFor()
    await page.getByText('2 audio episodes found. Playback has not been tested.',{exact:true}).waitFor()
    await click(page.getByRole('button',{name:'Continue',exact:true}))
    await click(page.getByRole('button',{name:'Add Source',exact:true}))
    await page.waitForURL(url=>url.pathname==='/sources')
    const vault=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('syndication258.vault:default')))
    assert.equal(vault.subscriptions[0].feedUrl,urls[kind])
    const episodes=Object.values(vault.episodes).flat()
    assert.equal(episodes.length,2)
    assert.equal(vault.subscriptions[0].title,title)
    for(let i=0;i<names.length;i++){
     const episode=episodes.find(ep=>ep.title===names[i])
     assert.equal(episode?.description,expected[i])
     assert.equal(episode?.audioUrl,fixture+'/'+(kind==='rss'?['rss-html','rss-mixed']:['atom-html','atom-xhtml'])[i]+'.mp3')
    }
    await page.getByRole('link',{name:'Open Podcasts',exact:true}).click()
    await page.waitForURL(url=>url.pathname==='/podcasts')
    await click(page.getByRole('button',{name:title+' (2)',exact:true}))
    const dialog=page.getByRole('dialog',{name:title,exact:true})
    await dialog.getByText(names[0],{exact:true}).waitFor()
    for(let i=0;i<names.length;i++){
     const article=dialog.locator('article').filter({has:page.getByText(names[i],{exact:true})})
     await exact(article,'.podcast-episode-desc',expected[i])
    }
   }
   const trace=await page.evaluate(()=>window.syndication258)
   assert.ok(trace.requests.length>=1&&trace.requests.every(url=>url===urls[kind]))
   run.requests=trace.requests
   assert.deepEqual(trace.wrong,[])
   assert.equal(await page.evaluate(()=>window.syndication258Executed===true),false)
   assert.deepEqual(errors,[])
   assert.deepEqual(blocked,[])
   assert.deepEqual((await Promise.all(assetChecks)).filter(Boolean),[])
   assert.ok(responses.includes('dist/index.html')&&responses.some(key=>key.endsWith('.js'))&&responses.some(key=>key.endsWith('.css'))&&fontResources.length,'Required script, style and font bytes must be observed and bound')
   for(const key of fontResources){assert.equal(run.assets[key],manifest.get(key));run.fontAssets[key]=run.assets[key]}
   await page.screenshot({path:path.join(evidence,kind+'.png'),animations:'disabled'})
  }finally{await context.close()}
 }
}catch(error){report.failure=String(error);throw error}
finally{try{await browser?.close()}finally{await writeFile(path.join(evidence,'receipt.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(report))}}
