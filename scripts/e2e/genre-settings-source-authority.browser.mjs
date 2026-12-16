import assert from 'node:assert/strict'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const root=path.resolve(process.env.KINORA_APP_ROOT??fileURLToPath(new URL('../../',import.meta.url)))
const outDir=path.resolve(process.env.KINORA_APP_DIST??path.join(root,'dist'))
const {preview}=await import(pathToFileURL(path.join(root,'node_modules/vite/dist/node/index.js')))
const {chromium}=await import(pathToFileURL(path.join(process.env.KINORA_BROWSER_TOOLS,'playwright-core/index.mjs')))
assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'', /^[0-9a-f]{40}$/)
assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),process.env.KINORA_E2E_EXPECTED_SHA)
const hash=b=>createHash('sha256').update(b).digest('hex')
const index=await readFile(path.join(outDir,'index.html'))
const host='127.0.0.1'
const old=process.env.KINORA_GENRE_RED==='1'
const aspect=process.env.KINORA_082_GENRE_ASPECT==='1'
const key='kinora.genreCustomizations.v1'
const artwork='/art/genres/action.jpg'
const portrait='/art/genres/drama.jpg'
const initial={version:1,customAliases:{},disabledGenreIds:[],hiddenGenreIds:[],customProviderMappings:{},lastRefreshedAt:1700000000000,customNames:{'science-fiction':'Owned archive fixture'},customArtwork:{'science-fiction':{landscape:artwork}}}
const s=await preview({root,configFile:false,build:{outDir},preview:{host,port:0,strictPort:true,open:false}})
const origin='http://'+host+':'+s.httpServer.address().port
let b
try{
 const response=await fetch(origin+'/settings/genres')
 assert.ok(response.ok)
 assert.equal(hash(Buffer.from(await response.arrayBuffer())),hash(index))
 b=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
  const c=await b.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const denied=[],errors=[]
   await c.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin||u.protocol==='data:')return r.continue();denied.push(u.origin);return r.abort()})
   await c.addInitScript(({key,initial,aspect,portrait})=>{
    if(localStorage.getItem('kinora.version.v1'))return
    localStorage.setItem('kinora.version.v1','0.6.2')
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
    if(aspect){
     localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true,contextualGuidance:false}))
     initial.customArtwork['science-fiction'].portrait=portrait
    }
    localStorage.setItem(key,JSON.stringify(initial))
   },{key,initial,aspect,portrait})
   const p=await c.newPage()
   p.on('pageerror',e=>errors.push(e.message))
   p.setDefaultTimeout(8000)
   const activate=l=>touch?l.tap():l.press('Enter')
   const saved=()=>p.evaluate(key=>localStorage.getItem(key),key)
   if(aspect){
    await p.goto(origin+'/discover')
    const before=await saved()
    const tile=p.getByRole('link',{name:'Browse Owned archive fixture genre',exact:true}).first()
    await tile.scrollIntoViewIfNeeded()
    const proof=await tile.evaluate(async el=>{
      const frame=el.querySelector('.genre-card-media'),img=frame.querySelector('img')
      await img.decode()
      const box=frame.getBoundingClientRect(),style=getComputedStyle(frame)
      return {width:box.width,height:box.height,ratio:style.aspectRatio,fit:getComputedStyle(img).objectFit,
        image:new URL(img.currentSrc).pathname,decoded:img.naturalWidth>0&&img.naturalHeight>0,
        variant:el.classList.contains('genre-card--portrait')?'portrait':'landscape'}
    })
    assert.deepEqual([proof.ratio,proof.fit,proof.image,proof.decoded,proof.variant],['16 / 9','cover',artwork,true,'landscape'])
    assert.ok(Math.abs(proof.width*9/16-proof.height)<1,'Actual mounted landscape media must measure 16:9')
    await activate(tile)
    await p.waitForURL(u=>u.pathname==='/genres/science-fiction')
    await p.getByRole('heading',{name:'Owned archive fixture',exact:true}).first().waitFor()
    await p.goBack()
    await tile.waitFor()
    assert.equal(await saved(),before,'Viewing and opening the genre must not rewrite either artwork role')
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({width,touch,proof,sha:process.env.KINORA_E2E_EXPECTED_SHA,indexSha256:hash(index)}))
    continue
   }
   await p.goto(origin+'/settings/genres')
   const wrap=p.locator('.genre-settings-wrap')
   await wrap.waitFor()
   const image=wrap.getByRole('img',{name:'Owned archive fixture',exact:true})
   await image.waitFor()
   assert.equal(await image.getAttribute('src'),artwork)
   await image.scrollIntoViewIfNeeded()
   assert.ok(await image.evaluate(img=>Promise.race([img.decode().then(()=>img.naturalWidth>0),new Promise(resolve=>setTimeout(()=>resolve(false),5500))])))
   const initialBytes=await saved()
   assert.deepEqual(JSON.parse(initialBytes),initial)
   const fake=wrap.getByRole('button',{name:'Refresh',exact:true})
   if(old){
    await p.evaluate(()=>{window.genreRefreshFires=[];window.addEventListener('kinora:genre-metadata-refreshed',e=>window.genreRefreshFires.push(e.detail.timestamp))})
    await activate(fake)
    await p.getByText('Genre metadata and artwork definitions refreshed',{exact:true}).first().waitFor()
    const next=JSON.parse(await saved())
    assert.notEqual(next.lastRefreshedAt,initial.lastRefreshedAt)
    assert.deepEqual({...next,lastRefreshedAt:initial.lastRefreshedAt},initial)
    assert.deepEqual(await p.evaluate(()=>window.genreRefreshFires),[next.lastRefreshedAt])
   }else{
    assert.equal(await fake.count(),0)
    assert.equal(await wrap.getByText(/Last refreshed/).count(),0)
    const link=wrap.getByRole('link',{name:'Sources',exact:true})
    await wrap.getByText(/Built-in genres and artwork update with Kinora/).waitFor()
    assert.equal(await link.getAttribute('href'),'/sources')
    const observed=initialBytes.replace('Owned archive fixture','Owned archive changed elsewhere')
    await p.evaluate(({key,observed})=>{const oldValue=localStorage.getItem(key);localStorage.setItem(key,observed);window.dispatchEvent(new StorageEvent('storage',{key,oldValue,newValue:observed}))},{key,observed})
    await wrap.getByRole('img',{name:'Owned archive changed elsewhere',exact:true}).waitFor()
    assert.equal(await saved(),observed)
    await activate(link)
    await p.waitForURL(origin+'/sources')
    await p.getByRole('heading',{name:'Sources',exact:true}).first().waitFor()
    await p.goBack()
    await p.waitForURL(origin+'/settings/genres')
    await wrap.getByRole('img',{name:'Owned archive changed elsewhere',exact:true}).waitFor()
    assert.equal(await saved(),observed)
   }
   assert.deepEqual(denied,[]);assert.deepEqual(errors,[])
   console.log(JSON.stringify({width,height,touch,old,index:hash(index),verified:true}))
  }finally{await c.close()}
 }
}finally{try{await b?.close()}finally{await s.close()}}
