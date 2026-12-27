#!/usr/bin/env node
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {existsSync,lstatSync,mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const ROOT=fileURLToPath(new URL('../',import.meta.url))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const fixedNative=['scripts/native-smoke/cli.test.mjs','scripts/native-smoke/profile-fixture.test.mjs','scripts/native-smoke/performance-budget.test.mjs','scripts/native-smoke/install-driver.test.mjs','scripts/native-smoke/caption-raster.test.mjs','scripts/native-smoke/control-readiness.test.mjs','scripts/native-smoke/podcast-seek-250.test.mjs']
const unique=items=>[...new Set(items)].sort()
function ordinaryPath(file){return typeof file==='string'&&file.length>0&&file.length<=4096&&!/[\\\x00-\x1f\x7f-\x9f]/.test(file)&&!path.isAbsolute(file)&&!file.split('/').some(part=>!part||part==='.'||part==='..')}
export function syntaxKind(file){
 if(!ordinaryPath(file)||!(/^(?:scripts\/|\.githooks\/)/.test(file)))return null
 if(/\.(?:mjs|js)$/.test(file))return 'module'
 if(/\.cjs$/.test(file))return 'commonjs'
 if(/\.sh$/.test(file)||/^\.githooks\/(?:pre-commit|pre-push)$/.test(file))return 'shell'
 if(/\.py$/.test(file))return 'python'
 return null
}
export function parseOperatorChanges(raw){
 if(raw==='')return []
 if(typeof raw!=='string'||!raw.endsWith('\0'))throw Error('Operator input inventory is malformed')
 const fields=raw.slice(0,-1).split('\0'),rows=[]
 if(fields.length%2)throw Error('Operator input inventory is malformed')
 for(let i=0;i<fields.length;i+=2){
  if(!/^[AMDT]$/.test(fields[i])||!ordinaryPath(fields[i+1]))throw Error('Unsafe changed operator path or status')
  rows.push({status:fields[i],file:fields[i+1]})
 }
 return rows
}
export function planOperatorPreflight(changes,{all=false}={}){
 const syntax=[],tests=[],vitestTests=[],visual=new Set()
 let native=false
 const commandToolChanged=all||changes.some(({file})=>/^(?:scripts\/rust-command-preflight\/|scripts\/operator-preflight|\.githooks\/)/.test(file))
 const desktopCommands=commandToolChanged||changes.some(({file})=>/^src-tauri\//.test(file)&&/(?:\.rs|\/Cargo\.toml|\/Cargo\.lock)$/.test(file))
 for(const {status,file} of changes){
  if(!ordinaryPath(file)||!(/^[AMDT]$/.test(status)))throw Error('Unsafe operator inventory')
  if(status==='T'&&syntaxKind(file))throw Error('Operator script type changed; inspect exact file')
  if(status!=='D'&&syntaxKind(file))syntax.push(file)
  if(status!=='D'&&/^scripts\/.*(?:\.node-test\.|\.test\.)[cm]?js$/.test(file)){
   if(file==='scripts/generate-store-manifests.test.mjs')vitestTests.push(file)
   else tests.push(file)
  }
  if(/^scripts\/native-smoke\/|^src-tauri\/|^scripts\/(?:ci-local\.sh|quality-gate\.sh|operator-preflight)/.test(file))native=true
  // These are actual maintained user-path scenarios selected by changed UI
  // inputs, not an assertion that every CSS selector has an automatic test.
  if(/^src\/(?:screens\/LiveTV|components\/(?:Program(?:me)?Detail|Epg|Dialog|Catchup)|lib\/(?:guide|time)|data\/days)|^scripts\/e2e\/guide-catch-up\.browser\.mjs$/.test(file))visual.add('guide')
  if(/^src\/(?:screens\/(?:Settings|Appearance)|lib\/(?:theme|typography|material|geometry)|state\/store)|^scripts\/e2e\/appearance-colour-role-reset\.browser\.mjs$/.test(file))visual.add('appearance')
  if(/^src\/(?:components\/(?:DownloadsModal|PodcastFeedModal|Dialog)|screens\/(?:Library|Podcasts)|lib\/downloader)|^src-tauri\/src\/downloader|^scripts\/(?:native-smoke\/download-090|e2e\/download-cleanup-090-current)/.test(file))visual.add('downloads')
  if(/^src\/.+\.css$|^scripts\/e2e\//.test(file))visual.add('hosted-ui')
  if(/^src\/styles\//.test(file)){for(const entry of ['guide','appearance','downloads'])visual.add(entry);native=true}
  if(/^src\/(?:components\/(?:DownloadsModal|PodcastFeedModal|Dialog)|screens\/(?:LiveTV|Library|Podcasts)|lib\/(?:downloader|guide))/.test(file))native=true
 }
 if(changes.some(({file})=>/^scripts\/(?:verify-release-assets|release-build-identity)\.cjs$/.test(file)))tests.push('scripts/release-build-identity.node-test.cjs')
 // The release fixture copies these production modules into an isolated repo.
 // Run the same combined verifier suite when any of its inputs changes.
 if(changes.some(({file})=>/^scripts\/(?:generate-updater-manifest\.cjs|verify-release-assets\.cjs|release-build-identity\.cjs|updater-release-notes\.cjs|android-update-verifier\.cjs|android-version\.cjs|VerifyAndroidBundle\.java)$/.test(file)||file==='src/lib/release-pipeline.test.ts'))vitestTests.push('src/lib/release-pipeline.test.ts')
 if(changes.some(({file})=>/^\.github\/workflows\/(?:promote|ci)\.yml$/.test(file)))tests.push('scripts/promote-required-checks.node-test.cjs')
 if(changes.some(({file})=>/^(?:scripts\/operator-preflight|scripts\/run-qualified-operator-preflight|\.githooks\/)/.test(file)))tests.push('scripts/operator-preflight.node-test.mjs')
 if(all){native=true;for(const entry of ['guide','appearance','downloads','hosted-ui'])visual.add(entry)}
 if(native)tests.push(...fixedNative)
 return {syntax:unique(syntax),nodeTests:unique(tests),vitestTests:unique(vitestTests),visual:[...visual].sort(),native,desktopCommands,desktopCommandTests:commandToolChanged}
}
function git(root,args,{buffer=false}={}){
 const r=spawnSync('git',args,{cwd:root,env:{...process.env,GIT_NO_REPLACE_OBJECTS:'1'},encoding:buffer?null:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']})
 if(r.error||r.status!==0)throw Error('Cannot inspect exact Git operator input: '+args[0])
 return r.stdout
}
function checkedBlob(root,ref,file){
 // Reject symlink/special entries from the actual index/tree, not the working
 // file alone. The operator source selected for parsing must be an ordinary blob.
 const entry=ref===':'?git(root,['ls-files','--stage','-z','--',file]):git(root,['ls-tree','-z',ref,'--',file])
 if(!/^(?:100644|100755) (?:blob )?[a-f0-9]{40,64}(?: 0)?\t[^\0]+\0$/.test(entry))throw Error('Operator source is not an ordinary single staged/committed blob: '+file)
 const bytes=git(root,['show',ref===':'?':'+file:ref+':'+file],{buffer:true})
 if(bytes.length>8*1024*1024||bytes.includes(0))throw Error('Operator source exceeds bounded textual syntax input: '+file)
 return bytes
}
export function syntaxCommand(kind){
 if(kind==='module'||kind==='commonjs')return [process.execPath,['--input-type='+kind,'--check']]
 if(kind==='shell')return ['bash',['-n']]
 if(kind==='python')return ['python3',['-c','import ast,sys; ast.parse(sys.stdin.buffer.read())']]
 throw Error('Unsupported script syntax kind')
}
function command(root,cmd,args,{input,env=process.env,timeout=120000}={}){
 const r=spawnSync(cmd,args,{cwd:root,env,input,stdio:[input===undefined?'ignore':'pipe','inherit','inherit'],timeout})
 return {exit:r.status,signal:r.signal??null,failed:Boolean(r.error)||r.status!==0,reason:r.error?.code??null}
}
function syntax(root,ref,file,invoke=command){
 const bytes=checkedBlob(root,ref,file),[cmd,args]=syntaxCommand(syntaxKind(file))
 return {...invoke(root,cmd,args,{input:bytes,timeout:15000}),file,sha256:sha(bytes)}
}
const desktopParserFiles=['Cargo.toml','Cargo.lock','src/main.rs']
const desktopInputLimit=64*1024*1024
function desktopCommandPreflight(root,ref,runTests,report,invoke){
 // Use exact selected index/tree parser source and all current native Rust inputs.
 // No working-tree substitutes, no GTK or Tauri compile, no dependency network fetch.
 // This scans unexpanded source only; hosted desktop Clippy is not replaced.
 // Fresh machines must provision the pinned Cargo cache via normal authorized setup.
 const list=ref===':'?git(root,['ls-files','-z','--','src-tauri']):git(root,['ls-tree','-r','--name-only','-z',ref,'--','src-tauri'])
 const files=list.split('\0').filter(file=>file.endsWith('.rs'))
 if(files.length===0||files.length>4096||!files.includes('src-tauri/src/lib.rs')||new Set(files).size!==files.length||files.some(file=>!ordinaryPath(file)||!file.startsWith('src-tauri/')))throw Error('Incomplete Rust command source inventory')
 const frames=[],zero=Buffer.from([0]);let total=0
 for(const file of files){
  const bytes=checkedBlob(root,ref,file),name=Buffer.from(file)
  total+=name.length+bytes.length+2
  if(total>desktopInputLimit)throw Error('Rust command source inventory exceeds bounded input')
  frames.push(name,zero,bytes,zero)
  report.inputs.push({file,sha256:sha(bytes)})
 }
 const parser=desktopParserFiles.map(file=>{
  const source='scripts/rust-command-preflight/'+file,bytes=checkedBlob(root,ref,source)
  report.parser.push({file:source,sha256:sha(bytes)})
  return {file,bytes}
 })
 const parent=realpathSync(tmpdir()),relative=path.relative(realpathSync(root),parent)
 if(!relative||!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))throw Error('Rust command checker requires temporary storage outside the checkout')
 const directory=mkdtempSync(path.join(parent,'kinora-command-check-'))
 try{
  mkdirSync(path.join(directory,'src'),{mode:0o700})
  for(const {file,bytes} of parser)writeFileSync(path.join(directory,file),bytes,{mode:0o600,flag:'wx'})
  const args=['--locked','--offline','--quiet','--manifest-path',path.join(directory,'Cargo.toml'),'--target-dir',path.join(directory,'target')]
  if(runTests){
   report.tests=invoke(directory,'cargo',['test',...args],{timeout:120000})
   if(report.tests.failed)throw Error('Rust command structural checker regression failed or offline Cargo cache/tool unavailable')
  }
  report.check=invoke(directory,'cargo',['run',...args],{input:Buffer.concat(frames,total),timeout:120000})
  if(report.check.failed)throw Error('Desktop Rust command structural preflight failed or offline Cargo cache/tool unavailable; hosted Clippy is still required')
  report.status='PASS'
 }finally{rmSync(directory,{recursive:true,force:true})}
}
function exactClean(root,head){
 if(git(root,['rev-parse','HEAD']).trim()!==head||git(root,['status','--porcelain=v1','--untracked-files=all','-z'])!=='')throw Error('Exact committed clean checkout required for operator preflight')
}
function selectedReceipt(out,report,root){
 if(!out)return
 const full=path.resolve(out),parent=path.dirname(full)
 const directory=lstatSync(parent)
 if(!path.isAbsolute(out)||full!==out||!directory.isDirectory()||realpathSync(parent)!==parent||process.platform!=='win32'&&(directory.uid!==process.getuid()||(directory.mode&0o077)!==0))throw Error('Receipt destination requires an exact external owner-private canonical directory')
 const relative=path.relative(root,full)
 if(!relative||!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))throw Error('Receipt must not write into the candidate repository')
 writeFileSync(full,JSON.stringify(report,null,2)+'\n',{mode:0o600,flag:'wx'})
}
export function parseOperatorArgs(argv){
 let mode,base,head,receipt,browser=false,native=false
 for(let i=0;i<argv.length;i++){
  const arg=argv[i]
  if(arg==='--staged'||arg==='--all'){if(mode)throw Error('Choose one operator scope');mode=arg.slice(2)}
  else if(arg==='--range'){if(mode)throw Error('Choose one operator scope');mode='range';base=argv[++i];head=argv[++i];if(!/^[a-f0-9]{40}$/.test(base??'')||!(/^[a-f0-9]{40}$/.test(head??''))||base===head)throw Error('Exact distinct full base and head SHA required')}
  else if(arg==='--receipt'){if(receipt||!argv[i+1])throw Error('Choose one new receipt path');receipt=argv[++i]}
  else if(arg==='--qualified-browser'){if(browser)throw Error('Duplicate browser mode');browser=true}
  else if(arg==='--qualified-native'){if(native)throw Error('Duplicate native mode');native=true}
  else throw Error('Unknown operator preflight option')
 }
 if(!mode||mode==='staged'&&(browser||native))throw Error('Staged preflight cannot certify an uncommitted runtime; choose committed range/all for explicit qualified runners')
 return {mode,base,head,receipt,browser,native}
}
function assertContractInputs(root){
 // Node/Vitest imports execute working-tree files. Refuse unstaged tracked
 // inputs anywhere and untracked/ignored files in code/operator roots; a
 // .gitignore entry is not authority for an unpublished imported module.
 if(git(root,['diff','--name-only','-z'])!==''||git(root,['ls-files','--others','-z','--','scripts','.githooks','src'])!==''||
   git(root,['ls-files','--others','--exclude-standard','-z'])!=='')throw Error('Operator contracts require exact staged or committed source without unstaged/untracked substitutes')
}
export function runOperatorPreflight(options,root=ROOT,invoke=command){
 const report={schema:1,gate:'local-operator-preflight-only',scope:options.mode,checkedAt:new Date().toISOString(),requestedHead:options.head??null,head:null,base:options.base??null,tree:null,indexSha256:null,plan:null,syntax:[],contracts:null,vitestContracts:null,browser:{status:'NOT_EVALUATED'},native:{status:'NOT_EVALUATED'},desktopCommands:{status:'NOT_SELECTED',inputs:[],parser:[],tests:null,check:null},hostedCIRequired:true,accepted:false}
 try{
  const head=git(root,['rev-parse','HEAD']).trim();report.head=head
  if(options.mode==='range'){
   exactClean(root,options.head)
   git(root,['merge-base','--is-ancestor',options.base,options.head])
  }else if(options.mode==='all')exactClean(root,head)
  const ref=options.mode==='staged'?':':head
  report.tree=options.mode==='staged'?null:git(root,['rev-parse',head+'^{tree}']).trim()
  report.indexSha256=options.mode==='staged'?sha(git(root,['ls-files','--stage','-z'],{buffer:true})):null
  const changes=options.mode==='all'?git(root,['ls-files','-z']).split('\0').filter(Boolean).map(file=>({status:'M',file})):
   parseOperatorChanges(git(root,options.mode==='staged'?['diff','--cached','--name-status','-z','--no-renames']:['diff','--name-status','-z','--no-renames',options.base,options.head]))
  const plan=planOperatorPreflight(changes,{all:options.mode==='all'});report.plan=plan
  report.browser={status:plan.visual.length?'NOT_RUN_UNQUALIFIED':'NOT_SELECTED'};report.native={status:plan.native?'NOT_RUN_UNQUALIFIED':'NOT_SELECTED'}
  const contractsSelected=plan.nodeTests.length||plan.vitestTests.length
  const executionSelected=contractsSelected||plan.desktopCommands||options.browser&&plan.visual.length||options.native&&plan.native
  if(executionSelected)assertContractInputs(root)
  for(const file of plan.syntax){
   const result=syntax(root,ref,file,invoke);report.syntax.push(result)
   if(result.failed)throw Error('Operator syntax refused: '+file)
  }
  if(plan.desktopCommands){
   report.desktopCommands.status='RUNNING'
   try{desktopCommandPreflight(root,ref,plan.desktopCommandTests,report.desktopCommands,invoke)}
   catch(error){report.desktopCommands.status='FAIL';throw error}
  }
  if(plan.nodeTests.length){
   for(const file of plan.nodeTests)checkedBlob(root,ref,file)
   report.contracts=invoke(root,process.execPath,['--test','--test-concurrency=1',...plan.nodeTests],{timeout:180000})
   if(report.contracts.failed)throw Error('Maintained operator contract failed')
  }
  if(plan.vitestTests.length){
   for(const file of plan.vitestTests)checkedBlob(root,ref,file)
   report.vitestContracts=invoke(root,process.execPath,['node_modules/vitest/vitest.mjs','run','--maxWorkers=1','--reporter=dot',...plan.vitestTests],{timeout:180000})
   if(report.vitestContracts.failed)throw Error('Maintained Vitest operator contract failed')
  }
  if(executionSelected)assertContractInputs(root)
  if(options.browser&&plan.visual.length){
   report.browser={status:'RUNNING',selection:plan.visual}
   const result=invoke(root,'bash',['scripts/run-qualified-operator-preflight.sh','browser',head,...plan.visual],{timeout:1800000})
   report.browser={status:result.failed?'FAIL':'PASS',selection:plan.visual,...result}
   if(result.failed)throw Error('Qualified actual Chromium operator failed')
  }
  if(options.native&&plan.native){
   report.native={status:'RUNNING'}
   const result=invoke(root,'bash',['scripts/run-qualified-operator-preflight.sh','native',head],{timeout:3600000})
   report.native={status:result.failed?'FAIL':'PASS',...result}
   if(result.failed)throw Error('Qualified actual Linux native operator failed')
  }
  if(options.mode!=='staged')exactClean(root,head)
  else if(report.indexSha256!==sha(git(root,['ls-files','--stage','-z'],{buffer:true})))throw Error('Staged operator input index changed')
  if(executionSelected)assertContractInputs(root)
  report.accepted=true
 }catch(error){report.failure=error.message}
 finally {selectedReceipt(options.receipt,report,root);console.log(JSON.stringify(report))}
 return report
}
export function main(argv=process.argv.slice(2)){
 try {
  const options=parseOperatorArgs(argv)
  // Owner opt-in for existing hooks, never implicit native runtime on a user's
  // ordinary desktop or Fedora. Explicit CLI flags also work for connector pushes.
  if(options.mode!=='staged'){
   options.browser||=process.env.KINORA_REQUIRE_QUALIFIED_BROWSER==='1'
   options.native||=process.env.KINORA_REQUIRE_QUALIFIED_NATIVE==='1'
  }
  return runOperatorPreflight(options).accepted?0:1
 }catch(error){console.error('Operator preflight refused:',error.message);return 1}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)process.exitCode=main()
