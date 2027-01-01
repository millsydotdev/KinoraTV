import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { access, mkdir, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { preview } from 'vite'
import path from 'node:path'
// Exercise the built application with disposable profiles, no upstream requests.
const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = process.env.KINORA_BROWSER_TOOLS
assert.ok(tools, 'Set KINORA_BROWSER_TOOLS to the qualified Playwright node_modules directory')
assert.ok(process.env.KINORA_CHROMIUM, 'Set KINORA_CHROMIUM to the qualified sandboxed Chromium binary')
await access(process.env.KINORA_CHROMIUM)
const safeDataSearch=process.env.KINORA_222_DATA_SEARCH==='1'
const staleAnchor=process.env.KINORA_222_STALE_ANCHOR
assert.ok(!staleAnchor || ['baseline','candidate'].includes(staleAnchor))
const castAvailability=process.env.KINORA_202_CAST_AVAILABILITY
assert.ok(!castAvailability||['baseline','candidate'].includes(castAvailability))
const soundMetadata=process.env.KINORA_202_SOUND_METADATA
assert.ok(!soundMetadata||['baseline','candidate'].includes(soundMetadata))
const audioLanguage=process.env.KINORA_202_AUDIO_LANGUAGE
assert.ok(!audioLanguage||['baseline','candidate'].includes(audioLanguage))
const historyOwner=process.env.KINORA_202_HISTORY_OWNER
assert.ok(!historyOwner||['baseline','candidate'].includes(historyOwner))
assert.ok([safeDataSearch,staleAnchor,soundMetadata,castAvailability,audioLanguage,historyOwner].filter(Boolean).length<=1,'Use one opt-in per run')
const revision=(safeDataSearch||staleAnchor||soundMetadata||castAvailability||audioLanguage||historyOwner)?execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim():null
const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
const safeDataDelta=safeDataSearch?createHash('sha256').update(execFileSync('git',['diff','--binary','HEAD'],{cwd:root})).digest('hex'):null
if(safeDataSearch)assert.equal(safeDataDelta,process.env.KINORA_E2E_EXPECTED_DIFF_SHA)
const audioDelta=audioLanguage?createHash('sha256').update(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html'],{cwd:root})).digest('hex'):null
if(audioLanguage)assert.equal(audioDelta,process.env.KINORA_202_AUDIO_PRODUCT_DELTA)
if(safeDataSearch||staleAnchor||soundMetadata||castAvailability||audioLanguage||historyOwner)assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)

await access(path.join(root, 'dist/index.html')).catch(() => { throw new Error('Run npm run build first') })
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false } })
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  if(safeDataSearch||staleAnchor||soundMetadata||castAvailability||audioLanguage||historyOwner)assert.deepEqual(Buffer.from(await (await fetch(origin+((audioLanguage||historyOwner)?'/settings/appearance':'/settings/data'))).arrayBuffer()),await readFile(path.join(root,'dist/index.html')))
  browser = await chromium.launch({ headless: true, chromiumSandbox: true, executablePath: process.env.KINORA_CHROMIUM })
  for (const [width,height,touch] of [[1440,900,false],[390,844,true]]) {
    const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
    try {
      await context.route('**/*', r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort())
      await context.addInitScript((safeDataSearch)=>{
        if(localStorage.getItem('kinora.version.v1')) return
        localStorage.setItem('kinora.version.v1','0.6.2')
        if(safeDataSearch)localStorage.setItem('kinora.prefs.v2',JSON.stringify({keepHistory:false,theme:'slate',subtitles:true,refreshSchedule:'manual'}))
        localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
        localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
      },safeDataSearch||Boolean(staleAnchor)||Boolean(historyOwner))
      const page=await context.newPage(), errors=[]
      page.on('pageerror', e=>errors.push(String(e)))
      page.setDefaultTimeout(6000)
      if(safeDataSearch){
        const cases=[
          ['export portable configuration','Export Settings (.json)','set-export-settings-json','Configuration Backup & Portability','Export Settings'],
          ['import portable configuration','Import Settings','set-import-settings','Configuration Backup & Portability','Import Settings'],
          ['reset profile preferences to defaults','Reset all settings','set-reset-all-settings','Reset','Reset'],
        ]
        const snapshot=()=>page.evaluate(()=>['kinora.prefs.v2','kinora.library.v2','kinora.onboarding.v2','kinora.active_profile.v1'].map(key=>localStorage.getItem(key)))
        const activate=(control)=>touch?control.tap():control.press('Enter')
        let downloads=0,filePickers=0
        page.on('download',()=>downloads++)
        page.on('filechooser',()=>filePickers++)
        await page.goto(origin+'/settings/data')
        const input=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
        await input.waitFor()
        await input.fill('no such control')
        const noResultsPopup=page.locator('.settings-search-results')
        await noResultsPopup.waitFor()
        assert.equal(await noResultsPopup.getByRole('status').textContent(),'No matching settings.')
        assert.equal(await input.getAttribute('aria-expanded'),'true')
        assert.equal(await input.getAttribute('aria-controls'),await noResultsPopup.getAttribute('id'))
        await input.press('Escape')
        assert.equal(await input.inputValue(),'')
        assert.equal(await input.getAttribute('aria-expanded'),'false')
        assert.equal(await input.getAttribute('aria-controls'),null)
        await noResultsPopup.waitFor({state:'detached'})
        assert.equal(await input.evaluate(element=>document.activeElement===element),true)
        for(const [query,label,id,group,buttonName] of cases){
          const groupButton=page.getByRole('button',{name:group,exact:true}).and(page.locator('button.collapsible-trigger'))
          if(await groupButton.getAttribute('aria-expanded')==='true')await activate(groupButton)
          assert.equal(await groupButton.getAttribute('aria-expanded'),'false')
          const before=await snapshot()
          await input.fill(query)
          const result=page.getByRole('listbox',{name:'Matching settings'}).getByRole('option',{name:label,exact:true})
          await result.waitFor()
          if(touch)await result.tap()
          else{
            const optionId=await result.getAttribute('id')
            const count=await page.getByRole('listbox',{name:'Matching settings'}).getByRole('option').count()
            for(let i=0;i<=count;i++){
              if(await input.getAttribute('aria-activedescendant')===optionId)break
              await input.press('ArrowDown')
            }
            assert.equal(await input.getAttribute('aria-activedescendant'),optionId)
            await input.press('Enter')
          }
          await page.waitForURL(u=>u.pathname==='/settings/data'&&u.searchParams.get('highlight')===id)
          await page.waitForFunction(target=>document.activeElement?.id===target,id)
          assert.equal(await groupButton.getAttribute('aria-expanded'),'true')
          const action=page.locator('#'+id).getByRole('button',{name:buttonName,exact:true})
          await action.waitFor()
          assert.equal(await page.getByRole('dialog').count(),0)
          assert.equal(downloads,0)
          assert.equal(filePickers,0)
          assert.deepEqual(await snapshot(),before)
          if(buttonName==='Reset'){
            await activate(action)
            const confirm=page.getByRole('dialog',{name:'Reset all settings?',exact:true})
            await confirm.waitFor()
            await confirm.getByText(/Your library is not touched/).waitFor()
            assert.equal(await confirm.evaluate(node=>node.matches(':modal')),true)
            if(evidence){
              await mkdir(path.resolve(evidence),{recursive:true})
              await page.screenshot({path:path.resolve(evidence,'222-safe-reset-'+width+'.png'),animations:'disabled'})
            }
            await activate(confirm.getByRole('button',{name:'Cancel',exact:true}))
            await confirm.waitFor({state:'hidden'})
            if(!touch)assert.equal(await action.evaluate(node=>node===document.activeElement),true)
            assert.deepEqual(await snapshot(),before)
            await activate(action)
            await confirm.waitFor()
            await activate(confirm.getByRole('button',{name:'Reset settings',exact:true}))
            await confirm.waitFor({state:'hidden'})
            await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').keepHistory===true)
            const reset=await snapshot()
            assert.deepEqual(reset.slice(1),before.slice(1))
            assert.equal(JSON.parse(reset[0]).refreshSchedule,'12h')
            await page.reload({waitUntil:'domcontentloaded'})
            await page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true}).waitFor()
            assert.deepEqual(await snapshot(),reset)
          }
        }
        assert.deepEqual(errors,[])
        console.log(JSON.stringify({revision,width,height,input:touch?'touch':'keyboard',exactSearchOwners:cases.map(x=>x[2]),openedClosedGroups:true,reset:'cancel preserved data; explicit reset persisted preferences only',filePickers,downloads,libraryAndSetupUnchanged:true}))
        continue
      }
      if(staleAnchor){
        const address='/settings/appearance?highlight=set-retired-control-222'
        await page.goto(origin+address,{waitUntil:'domcontentloaded'})
        const input=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
        await input.waitFor()
        const before=await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
        const notice=page.getByRole('status').filter({hasText:'This setting shortcut is no longer available here.'})
        assert.ok(before)
        if(staleAnchor==='candidate') await notice.waitFor()
        else {
          const appeared=await notice.waitFor({timeout:900}).then(()=>true,()=>false)
          assert.equal(appeared,false)
        }
        assert.equal(new URL(page.url()).pathname+new URL(page.url()).search,address)
        await input.fill('Accent colour')
        const option=page.getByRole('option',{name:'Accent colour',exact:true})
        await option.waitFor()
        if(touch)await option.tap()
        else {
          const id=await option.getAttribute('id')
          for(let i=0;i<=await page.getByRole('option').count();i++){
            if(await input.getAttribute('aria-activedescendant')===id)break
            await input.press('ArrowDown')
          }
          assert.equal(await input.getAttribute('aria-activedescendant'),id)
          await input.press('Enter')
        }
        await page.waitForURL(u=>u.pathname==='/settings/appearance'&&u.searchParams.get('highlight')==='set-accent-colour')
        await page.waitForFunction(()=>document.activeElement?.id==='set-accent-colour')
        await notice.waitFor({state:'detached'})
        assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),before)
        assert.deepEqual(errors,[])
        console.log(JSON.stringify({revision,width,height,staleAnchorMode:staleAnchor,staleAnchorExplained:staleAnchor==='candidate',exactSearchRecovery:true,preferencesUnchanged:true}))
        continue
      }
      if(castAvailability){
        let externalRequests=0
        page.on('request',request=>{if(new URL(request.url()).origin!==origin)externalRequests++})
        await page.goto(origin+'/settings')
        const input=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
        await input.waitFor()
        const storage=()=>page.evaluate(()=>Object.fromEntries(Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter(key=>key.startsWith('kinora.')&&!key.startsWith('kinora.settings.group.')&&(key.includes('flag')||key.includes('prefs')||key.includes('source'))).sort().map(key=>[key,localStorage.getItem(key)])))
        const before=await storage()
        await input.fill('DLNA discovery')
        const list=page.getByRole('listbox',{name:'Matching settings'})
        const result=list.getByRole('option',{name:'DLNA discovery',exact:true})
        await result.waitFor()
        if(touch)await result.tap()
        else {
          const id=await result.getAttribute('id')
          const count=await list.getByRole('option').count()
          for(let i=0;i<=count;i++){
            if(await input.getAttribute('aria-activedescendant')===id)break
            await input.press('ArrowDown')
          }
          assert.equal(await input.getAttribute('aria-activedescendant'),id)
          await input.press('Enter')
        }
        const rowId='set-dlna-upnp-av'
        await page.waitForURL(u=>u.pathname==='/settings/casting'&&u.searchParams.get('highlight')===rowId)
        await page.waitForFunction(id=>document.activeElement?.id===id,rowId)
        const row=page.locator('#'+rowId)
        assert.equal(await row.count(),1)
        const scan=page.getByRole('button',{name:'Scan Network',exact:true})
        await scan.waitFor()
        const disabled=await scan.isDisabled()
        assert.equal(disabled,castAvailability==='candidate')
        if(disabled){
          await row.getByText('Unavailable in this browser',{exact:true}).waitFor()
          await page.getByText('Receiver discovery is unavailable in this browser. Open the desktop app to look for receivers.',{exact:true}).waitFor()
        }else{
          await row.getByText('Supported (UPnP AV)',{exact:true}).waitFor()
        }
        assert.equal(externalRequests,0)
        assert.deepEqual(await storage(),before)
        assert.deepEqual(errors,[])
        console.log(JSON.stringify({revision,width,height,castAvailability,disabled,correctSettingsTarget:true,savedSettingsUntouched:true,externalRequests}))
        continue
      }
      if(soundMetadata){
        await page.addInitScript(({touch})=>{
          const key='kinora.prefs.v2'
          localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)??'{}'), soundFeedback:touch}))
          if(touch)Object.defineProperty(window,'AudioContext',{value:undefined,configurable:true})
        },{touch})
        await page.goto(origin+'/settings/appearance',{waitUntil:'domcontentloaded'})
        const search=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
        await search.waitFor()
        const before=await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
        await search.fill('Interface sound level')
        const option=page.getByRole('listbox',{name:'Matching settings'}).getByRole('option',{name:'Interface sound level',exact:true})
        await option.waitFor()
        const desc=await option.getAttribute('aria-description')
        assert.equal(desc,'Set interface cue volume independently of the media player.'+(soundMetadata==='candidate'?' Default: 100%. Requires Interface sounds to be on and browser audio to be available.':''))
        if(touch)await option.tap()
        else {
          for(let i=0;i<=await page.getByRole('option').count();i++){
            if(await search.getAttribute('aria-activedescendant')===await option.getAttribute('id'))break;
            await search.press('ArrowDown');
          }
          assert.equal(await search.getAttribute('aria-activedescendant'),await option.getAttribute('id'))
          await search.press('Enter')
        }
        await page.waitForURL(u=>u.pathname==='/settings/audio'&&u.searchParams.get('highlight')==='set-interface-sound-level')
        await page.waitForFunction(()=>document.activeElement?.id==='set-interface-sound-level')
        const row=page.locator('#set-interface-sound-level')
        const slider=row.getByRole('slider',{name:'Interface sound level',exact:true})
        assert.equal(await slider.isDisabled(),true)
        const hint=touch&&soundMetadata==='candidate'?'Interface sounds are unavailable in this session.':touch?'Changes interface cues only, not programme or music volume.':'Turn on Interface sounds to adjust this level.'
        await row.getByText(hint,{exact:true}).waitFor()
        assert.equal(await slider.getAttribute('aria-valuetext'),'100%')
        assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),before)
        assert.deepEqual(errors,[])
        console.log(JSON.stringify({revision,width,height,soundMetadata,disabledBy:touch?'no authored AudioContext capability':'master off',exactOwner:true,searchDoesNotWrite:true}))
        continue
      }
      if(audioLanguage){
        const address=origin+'/settings/appearance'
        const state=()=>page.evaluate(()=>({
          prefs:JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}'),
          guest:localStorage.getItem('kinora.prefs.v2.guest'),
          library:localStorage.getItem('kinora.library.v2'),
        }))
        const go=async()=>{
          await page.goto(address,{waitUntil:'domcontentloaded'})
          const input=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
          await input.waitFor()
          const before=await state()
          await input.fill('Preferred audio language')
          const option=page.getByRole('listbox',{name:'Matching settings'}).getByRole('option',{name:'Preferred audio language',exact:true})
          await option.waitFor()
          assert.equal(await option.getAttribute('aria-description'),audioLanguage==='candidate'?'Default: English. Chosen when a stream offers more than one.':null)
          if(touch)await option.tap()
          else {
            const id=await option.getAttribute('id')
            await input.press('ArrowDown')
            assert.equal(await input.getAttribute('aria-activedescendant'),id)
            await input.press('Enter')
          }
          await page.waitForURL(u=>u.pathname==='/settings/audio'&&u.searchParams.get('highlight')==='set-preferred-language')
          await page.waitForFunction(()=>document.activeElement?.id==='set-preferred-language')
          assert.deepEqual(await state(),before)
          return before
        }
        const before=await go()
        const language=page.locator('#set-preferred-language').getByRole('combobox',{name:'Preferred language',exact:true})
        assert.equal(await language.inputValue(),'English')
        await language.selectOption('Welsh')
        await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').audioLanguage==='Welsh')
        const after=await state()
        assert.equal(after.prefs.audioLanguage,'Welsh')
        const {audioLanguage:_before,...beforeOther}=before.prefs
        const {audioLanguage:_after,...afterOther}=after.prefs
        // First persistence may materialize default prefs; if so compare the keys that were previously present.
        for(const key of Object.keys(beforeOther))assert.deepEqual(afterOther[key],beforeOther[key])
        assert.equal(after.guest,before.guest)
        assert.equal(after.library,before.library)
        assert.deepEqual(await go(),after)
        assert.equal(await language.inputValue(),'Welsh')
        assert.deepEqual(errors,[])
        console.log(JSON.stringify({revision,width,height,audioLanguage,audioDelta,exactOwner:true,searchReadOnly:true,explicitSelectionPersisted:true}))
        continue
      }
      if(historyOwner){
        const green=historyOwner==='candidate'
        const state=()=>page.evaluate(()=>['kinora.prefs.v2','kinora.library.v2','kinora.active_profile.v1','kinora.prefs.v2.guest'].map(k=>localStorage.getItem(k)))
        const go=async(query,label,id)=>{
          await page.goto(origin+'/settings/appearance',{waitUntil:'domcontentloaded'})
          const input=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
          await input.waitFor()
          const before=await state()
          assert.equal(JSON.parse(before[0]).keepHistory,false)
          await input.fill(query)
          const list=page.getByRole('listbox',{name:'Matching settings'})
          const option=list.getByRole('option',{name:label,exact:true})
          await option.waitFor()
          if(query==='history'){
            assert.equal(await list.getByRole('option',{name:'Film layout and history',exact:true}).count(),green?0:1)
            assert.equal(await list.getByRole('option',{name:'Keep viewing history',exact:true}).count(),green?1:0)
            if(green)assert.match(await option.getAttribute('aria-description'),/Default: On\./)
          }
          if(touch)await option.tap()
          else {
            const oid=await option.getAttribute('id')
            const count=await list.getByRole('option').count()
            for(let n=0;n<count;n++){
              await input.press('ArrowDown')
              if(await input.getAttribute('aria-activedescendant')===oid)break
            }
            assert.equal(await input.getAttribute('aria-activedescendant'),oid)
            await input.press('Enter')
          }
          await page.waitForURL(u=>u.pathname==='/settings/library'&&u.searchParams.get('highlight')===id)
          await page.waitForFunction(row=>document.activeElement?.id===row,id)
          const consent=page.getByRole('switch',{name:'Keep viewing history',exact:true})
          await consent.waitFor()
          assert.equal(await consent.getAttribute('aria-checked'),'false')
          assert.deepEqual(await state(),before)
        }
        await go('history',green?'Keep viewing history':'Film layout and history',green?'set-keep-viewing-history':'set-film-layout')
        await go('Film layout',green?'Film layout':'Film layout and history','set-film-layout')
        assert.deepEqual(errors,[])
        console.log(JSON.stringify({revision,width,height,mode:historyOwner,historyOwner:green?'set-keep-viewing-history':'set-film-layout',filmOwner:'set-film-layout',writes:false}))
        continue
      }
      const destinations = [
        ['Accent colour','set-accent-colour','appearance'],
        ['Theme presets','set-curated-visual-presets','appearance'],
        ['Text size and motion','set-text-scale','appearance'],
        ['Glass material controls','material-preset','appearance',true,false],
        ['Material performance tier','material-performance-tier','appearance',true,true],
        ['Live material preview','appearance-studio-stage-title','appearance',false,false,false],
        ['Automatic refresh schedule','set-refresh-sources','sources'],
        ['Notifications','set-notifications','notifications'],
        ['Feature flags','set-feature-flags','labs'],
        ['Updates','set-updates','about'],
      ]
      for(const [label,id,section,materialOpen=false,advancedOpen=false,fineTuneOpen=section==='appearance'] of destinations) {
        await page.goto(origin+'/settings/appearance',{waitUntil:'domcontentloaded'})
        const input=page.getByRole('combobox',{name:'Find a setting',exact:true}).filter({visible:true})
        await input.waitFor()
        assert.equal(await page.locator('details.appearance-customize').evaluate(e=>e.open),false)
        const before=await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
        await input.fill(label)
        const option=page.getByRole('listbox',{name:'Matching settings'}).getByRole('option',{name:label,exact:true})
        await option.waitFor()
        if (touch) await option.tap()
        else {
          const optionId=await option.getAttribute('id')
          const optionCount=await page.getByRole('listbox',{name:'Matching settings'}).getByRole('option').count()
          for(let i=0;i<=optionCount;i++) {
            if(await input.getAttribute('aria-activedescendant')===optionId) break
            await input.press('ArrowDown')
          }
          assert.equal(await input.getAttribute('aria-activedescendant'),optionId)
          await input.press('Enter')
        }
        await page.waitForURL(u=>u.pathname==='/settings/'+section && u.searchParams.get('highlight')===id)
        await page.waitForFunction(id=>document.activeElement?.id===id,id)
        if (section === 'appearance') {
          assert.equal(await page.locator('details.appearance-customize').evaluate(e=>e.open),fineTuneOpen)
          assert.equal(await page.locator('details.appearance-material-disclosure').evaluate(e=>e.open),materialOpen)
          assert.equal(await page.locator('details.settings-material-advanced').filter({has:page.locator('#material-performance-tier')}).evaluate(e=>e.open),advancedOpen)
        }
        const target=page.locator('#'+id)
        if(materialOpen) assert.equal(await target.evaluate(element=>element instanceof HTMLSelectElement),true)
        const shown=await target.evaluate(e=>{const b=e.getBoundingClientRect();return b.bottom>0&&b.top<innerHeight&&b.right>0&&b.left<innerWidth})
        assert.equal(shown,true)
        assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),before)
        console.log(JSON.stringify({width,height,touch,label,id,status:"passed"}))
      }
      const activate = (control) => touch ? control.tap() : control.press('Enter')
      for (const address of ['/settings/retired-category','/settings?section=retired-category']) {
        await page.goto(origin+address,{waitUntil:'domcontentloaded'})
        await page.waitForURL(u=>u.pathname==='/settings/retired-category')
        const panel=page.getByRole('region',{name:'Settings options'})
        await panel.getByRole('heading',{name:'Settings section not found',exact:true}).waitFor()
        assert.equal(await panel.getByText('Software updates',{exact:true}).count(),0)
        await activate(panel.getByRole('link',{name:'Open Appearance',exact:true}))
        await page.waitForURL(u=>u.pathname==='/settings/appearance')
      }
      await page.goto(origin+'/help',{waitUntil:'domcontentloaded'})
      const diagnostics=page.getByRole('navigation',{name:'Quick help'}).getByRole('link',{name:'Diagnostics',exact:true})
      await activate(diagnostics)
      await page.waitForURL(u=>u.pathname==='/settings/data' && u.searchParams.get('highlight')==='set-diagnostic-report')
      await page.waitForFunction(()=>document.activeElement?.id==='set-diagnostic-report')
      await page.locator('#set-diagnostic-report').getByRole('button',{name:'Review report',exact:true}).waitFor()
      await page.goto(origin+'/settings/about',{waitUntil:'domcontentloaded'})
      const updates=page.getByRole('group',{name:'Software updates',exact:true})
      await updates.getByText('Update checks are available in the installed app, not in this browser preview.',{exact:true}).waitFor()
      assert.equal(await page.locator('#set-updates').count(),1)
      assert.equal(await updates.getByRole('button',{name:'Check for updates',exact:true}).count(),0)
      assert.equal(await updates.getByRole('combobox',{name:'Update release channel',exact:true}).count(),0)
      assert.equal(await page.getByRole('switch',{name:'Automatic update checks',exact:true}).count(),0)
      const checkedBefore=await page.evaluate(()=>localStorage.getItem('kinora.update_last_checked.v1'))
      await activate(updates.getByRole('button',{name:"What's New & History",exact:true}))
      const notes=page.locator('dialog.whats-new-backdrop[open]')
      await notes.waitFor()
      await activate(notes.getByRole('button',{name:'Close release notes',exact:true}))
      await notes.waitFor({state:'hidden'})
      assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.update_last_checked.v1')),checkedBefore)
      console.log(JSON.stringify({width,touch,retiredSettings:true,diagnosticFocus:true,webUpdaterUnavailable:true,releaseNotesRetained:true}))
      assert.deepEqual(errors,[])
    } finally {await context.close()}
  }
} finally {
  try { await browser?.close() } finally { await server.close() }
}

