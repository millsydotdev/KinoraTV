import assert from 'node:assert/strict'
import {test} from 'node:test'
import {chmodSync,mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {execFileSync,spawnSync} from 'node:child_process'
import {parseOperatorChanges,planOperatorPreflight,parseOperatorArgs,runOperatorPreflight,syntaxKind,syntaxCommand} from './operator-preflight.mjs'
test('operator inventory maps exact native paths and CSS to maintained actual scenarios without declaring runtime passed',()=>{
 const rows=parseOperatorChanges('M\0scripts/native-smoke/download-090.mjs\0M\0src/screens/LiveTV.css\0M\0src/screens/Settings.css\0M\0src/components/DownloadsModal.css\0M\0scripts/e2e/guide-catch-up.browser.mjs\0D\0scripts/e2e/retired.mjs\0')
 const plan=planOperatorPreflight(rows)
 assert.deepEqual(plan.syntax,['scripts/e2e/guide-catch-up.browser.mjs','scripts/native-smoke/download-090.mjs'])
 assert.deepEqual(plan.visual,['appearance','downloads','guide','hosted-ui'])
 assert.equal(plan.native,true)
 for(const name of ['cli','profile-fixture','performance-budget','install-driver','caption-raster','control-readiness','podcast-seek-250'])assert.ok(plan.nodeTests.includes('scripts/native-smoke/'+name+'.test.mjs'))
 assert.throws(()=>planOperatorPreflight([{status:'T',file:'scripts/native-smoke/smoke.mjs'}]),/type changed/)
 assert.throws(()=>parseOperatorChanges('M\0../foreign\0'),/Unsafe/)
 assert.throws(()=>parseOperatorChanges('R100\0a\0b\0'))
 assert.throws(()=>parseOperatorArgs(['--staged','--qualified-native']),/uncommitted/)
 assert.throws(()=>parseOperatorArgs(['--range','HEAD','HEAD']),/SHA/)
 assert.throws(()=>parseOperatorArgs(['--range','a'.repeat(40),'a'.repeat(40)]),/distinct/)
 const all=planOperatorPreflight([{status:'M',file:'scripts/generate-store-manifests.test.mjs'},{status:'M',file:'scripts/e2e/setup-ink-differential.test.mjs'}],{all:true})
 assert.deepEqual(all.vitestTests,['scripts/generate-store-manifests.test.mjs']);assert.ok(all.nodeTests.includes('scripts/e2e/setup-ink-differential.test.mjs'));assert.ok(!all.nodeTests.includes('scripts/generate-store-manifests.test.mjs'))
 assert.throws(()=>parseOperatorArgs(['--all','--skip']),/Unknown/)
 assert.deepEqual(planOperatorPreflight([{status:'M',file:'src/styles/global.css'}]).visual,['appearance','downloads','guide','hosted-ui'])
})
test('desktop Rust command checker is selected for edits, deletion and tool authority, never a hosted signoff',()=>{
 const select=(status,file)=>planOperatorPreflight([{status,file}])
 assert.equal(select('M','src-tauri/src/lib.rs').desktopCommands,true)
 assert.equal(select('D','src-tauri/src/removed.rs').desktopCommands,true)
 assert.equal(select('T','src-tauri/src/lib.rs').desktopCommands,true)
 assert.equal(select('M','src-tauri/Cargo.lock').desktopCommands,true)
 assert.equal(select('D','scripts/rust-command-preflight/src/main.rs').desktopCommands,true)
 assert.equal(select('D','scripts/rust-command-preflight/src/main.rs').desktopCommandTests,true)
 assert.equal(select('M','src/screens/Home.tsx').desktopCommands,false)
 assert.equal(planOperatorPreflight([],{all:true}).desktopCommandTests,true)
})
test('desktop command preflight binds actual staged source and fails closed before operator contracts',t=>{
 const root=realpathSync(mkdtempSync(path.join(tmpdir(),'kinora-rust-command-index-')))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const originalGit=Object.entries(process.env).filter(([key])=>/^GIT_/i.test(key));for(const [key] of originalGit)delete process.env[key];t.after(()=>{for(const [key,value] of originalGit)process.env[key]=value})
 const g=(...args)=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','pipe']}).toString().trim()
 g('init');g('config','core.hooksPath','/dev/null');g('config','user.name','Disposable');g('config','user.email','operator@example.invalid');g('config','commit.gpgsign','false')
 mkdirSync(path.join(root,'src-tauri/src'),{recursive:true})
 mkdirSync(path.join(root,'scripts/rust-command-preflight/src'),{recursive:true})
 for(const file of ['Cargo.toml','Cargo.lock','src/main.rs']){
  const name='scripts/rust-command-preflight/'+file
  writeFileSync(path.join(root,name),readFileSync(new URL('../'+name,import.meta.url)))
 }
 const source=path.join(root,'src-tauri/src/lib.rs')
 writeFileSync(source,'fn main() {}\n');g('add','.');g('commit','-m','base')
 const next='#[tauri::command] fn invalid(a:A,b:B,c:C,d:D,e:E,f:F,g:G,h:H) {}\n'
 writeFileSync(source,next);g('add','.')
 let called=0
 const result=runOperatorPreflight(parseOperatorArgs(['--staged']),root,(cwd,cmd,args,options)=>{
  called++
  assert.equal(cmd,'cargo');assert.ok(args.includes('--locked'));assert.ok(args.includes('--offline'))
  assert.equal(args[0],'run')
  assert.equal(options.input.toString(),'src-tauri/src/lib.rs\0'+next+'\0')
  assert.equal(readFileSync(path.join(cwd,'Cargo.toml'),'utf8'),readFileSync(path.join(root,'scripts/rust-command-preflight/Cargo.toml'),'utf8'))
  return {failed:true,exit:1,signal:null,reason:null}
 })
 assert.equal(called,1)
 assert.equal(result.accepted,false)
 assert.equal(result.desktopCommands.status,'FAIL')
 assert.equal(result.desktopCommands.inputs.length,1)
 assert.equal(result.desktopCommands.parser.length,3)
 assert.match(result.failure,/structural preflight failed/)
 assert.equal(result.hostedCIRequired,true)
 assert.equal(result.contracts,null)
})
test('actual syntax commands parse without executing JS, shell or Python sources',()=>{
 for(const [file,valid,invalid] of [
  ['scripts/a.mjs','throw Error("must not execute")','const ='],
  ['scripts/a.cjs','throw Error("must not execute")','const ='],
  ['scripts/a.sh','exit 42','if then'],
  ['scripts/a.py','raise Exception("must not execute")','def :']
 ]){
  const [cmd,args]=syntaxCommand(syntaxKind(file))
  const run=input=>spawnSync(cmd,args,{input,encoding:'utf8',timeout:5000})
  assert.equal(run(valid).status,0,file+' valid syntax should not execute')
  assert.notEqual(run(invalid).status,0,file+' invalid syntax must fail')
 }
})
test('staged syntax checks exact index bytes, failure cannot be hidden by valid unstaged script',t=>{
 const root=mkdtempSync(path.join(tmpdir(),'kinora-operator-index-'));t.after(()=>rmSync(root,{recursive:true,force:true}))
 const originalGit=Object.entries(process.env).filter(([key])=>/^GIT_/i.test(key));for(const [key] of originalGit)delete process.env[key];t.after(()=>{for(const [key,value] of originalGit)process.env[key]=value})
 const env={...process.env}
 const g=(...args)=>execFileSync('git',args,{cwd:root,env,stdio:['ignore','pipe','pipe']}).toString().trim()
 g('init');g('config','core.hooksPath','/dev/null');g('config','user.name','Disposable');g('config','user.email','operator@example.invalid');g('config','commit.gpgsign','false')
 mkdirSync(path.join(root,'scripts'));const file=path.join(root,'scripts','a.mjs')
 writeFileSync(file,'export const valid=1\n');g('add','.');g('commit','-m','base')
 writeFileSync(file,'const =');g('add','.');writeFileSync(file,'export const valid=2\n')
 const result=runOperatorPreflight(parseOperatorArgs(['--staged']),root)
 assert.equal(result.accepted,false);assert.equal(result.syntax.length,1);assert.equal(result.syntax[0].failed,true)
 assert.match(result.failure,/Operator syntax refused/)
 g('add','.');const accepted=runOperatorPreflight(parseOperatorArgs(['--staged']),root)
 assert.equal(accepted.accepted,true);assert.equal(accepted.browser.status,'NOT_SELECTED');assert.equal(accepted.native.status,'NOT_SELECTED')
})
test('operator contracts block ignored/untracked source substitutions and distinguish failed connector preflight receipt',t=>{
 const root=realpathSync(mkdtempSync(path.join(tmpdir(),'kinora-operator-source-'))),receipts=realpathSync(mkdtempSync(path.join(tmpdir(),'kinora-operator-receipts-')))
 t.after(()=>{rmSync(root,{recursive:true,force:true});rmSync(receipts,{recursive:true,force:true})})
 const originalGit=Object.entries(process.env).filter(([key])=>/^GIT_/i.test(key));for(const [key] of originalGit)delete process.env[key];t.after(()=>{for(const [key,value] of originalGit)process.env[key]=value})
 const g=(...args)=>execFileSync('git',args,{cwd:root,stdio:['ignore','pipe','pipe']}).toString().trim()
 g('init');g('config','core.hooksPath','/dev/null');g('config','user.name','Disposable');g('config','user.email','operator@example.invalid');g('config','commit.gpgsign','false')
 mkdirSync(path.join(root,'scripts'));writeFileSync(path.join(root,'.gitignore'),'scripts/hidden.mjs\n')
 const testFile=path.join(root,'scripts','a.test.mjs');writeFileSync(testFile,'// base authored test\n');g('add','.');g('commit','-m','base');const base=g('rev-parse','HEAD')
 writeFileSync(testFile,'// new authored test\n');g('add','.');g('commit','-m','new');const head=g('rev-parse','HEAD')
 writeFileSync(path.join(root,'scripts','hidden.mjs'),'throw Error("untracked ignored module must not execute")')
 let launched=0
 const refused=runOperatorPreflight(parseOperatorArgs(['--range',base,head]),root,()=>{launched++;throw Error('unexpected launch')})
 assert.equal(refused.accepted,false);assert.equal(launched,0);assert.match(refused.failure,/unstaged\/untracked/)
 rmSync(path.join(root,'scripts','hidden.mjs'));writeFileSync(path.join(root,'ordinary-untracked'),'foreign')
 const receipt=path.join(receipts,'failed.json')
 const failed=runOperatorPreflight(parseOperatorArgs(['--range',base,head,'--receipt',receipt]),root,()=>{launched++;throw Error('unexpected launch')})
 assert.equal(failed.accepted,false);assert.equal(launched,0);assert.match(failed.failure,/clean checkout/)
 assert.deepEqual(JSON.parse(readFileSync(receipt,'utf8')),failed);assert.equal(failed.requestedHead,head);assert.equal(failed.head,head);assert.equal(failed.hostedCIRequired,true)
})
test('actual precommit hook checks deletion-only operators and blocks missing Cargo on removed native input',t=>{
 const root=realpathSync(mkdtempSync(path.join(tmpdir(),'kinora-deletion-hook-')));t.after(()=>rmSync(root,{recursive:true,force:true}))
 const bin=path.join(root,'bin'),trace=path.join(root,'trace');mkdirSync(bin);writeFileSync(trace,'')
 const shell=execFileSync('bash',['-c','command -v bash'],{encoding:'utf8'}).trim(),grep=execFileSync('bash',['-c','command -v grep'],{encoding:'utf8'}).trim()
 const install=(name,body)=>{const file=path.join(bin,name);writeFileSync(file,'#!/bin/sh\n'+body+'\n');chmodSync(file,0o700)}
 install('git','case "$*" in "rev-parse --show-toplevel") printf "%s\\n" "$FIXTURE_ROOT";; "diff --cached --name-only --diff-filter=ACMRTD"|"diff --cached --name-only --diff-filter=DT") printf "%s\\n" "$REMOVED";; "diff --cached --name-only --diff-filter=ACMR") :;; *) exit 91;; esac')
 install('node','printf "%s\\n" "node $*" >> "$TRACE"; exit 0')
 install('npm','printf "%s\\n" "npm $*" >> "$TRACE"; exit 0')
 install('grep','exec '+JSON.stringify(grep)+' "$@"')
 const hook=path.resolve('.githooks/pre-commit'),run=removed=>spawnSync(shell,['--noprofile','--norc',hook],{cwd:root,env:{PATH:bin,FIXTURE_ROOT:root,TRACE:trace,REMOVED:removed},encoding:'utf8'})
 const script=run('scripts/e2e/removed.mjs')
 assert.equal(script.status,0,script.stderr);assert.match(readFileSync(trace,'utf8'),/node scripts\/operator-preflight.mjs --staged/)
 writeFileSync(trace,'')
 const native=run('src-tauri/src/removed.rs')
 assert.equal(native.status,1,native.stderr);assert.match(native.stderr,/cargo is required/);assert.match(readFileSync(trace,'utf8'),/operator-preflight.mjs --staged/)
 writeFileSync(trace,'')
 const deletedTs=run('src/screens/Removed.tsx')
 assert.equal(deletedTs.status,0,deletedTs.stderr);assert.match(readFileSync(trace,'utf8'),/npm run typecheck/);assert.match(readFileSync(trace,'utf8'),/npm test/);assert.doesNotMatch(readFileSync(trace,'utf8'),/vitest related/)
})
test('all dedicated native phase names validate without starting a driver',()=>{
 for(const phase of ['download-090-start','download-090-resume','download-090-offline','dvr-075']){
  const r=spawnSync(process.execPath,['scripts/native-smoke/smoke.mjs','--check-phase',phase,'dev'],{encoding:'utf8',timeout:5000})
  assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'')
 }
})

test('release verifier dependencies select the combined Vitest fixture',()=>{
 const suite='src/lib/release-pipeline.test.ts'
 for(const file of ['scripts/verify-release-assets.cjs','scripts/release-build-identity.cjs',
   'scripts/generate-updater-manifest.cjs','scripts/updater-release-notes.cjs',
   'scripts/android-update-verifier.cjs','scripts/android-version.cjs','scripts/VerifyAndroidBundle.java',suite]){
  for(const status of ['M','D']){
   const plan=planOperatorPreflight([{status,file}])
   assert.ok(plan.vitestTests.includes(suite),file)
   if(['scripts/verify-release-assets.cjs','scripts/release-build-identity.cjs'].includes(file))
    assert.ok(plan.nodeTests.includes('scripts/release-build-identity.node-test.cjs'),file)
  }
 }
 assert.ok(!planOperatorPreflight([{status:'M',file:'scripts/unrelated.cjs'}]).vitestTests.includes(suite))
})

test('qualified browser launch enters loopback isolation and drops privileges',()=>{
 const launcher=readFileSync(new URL('./run-qualified-operator-preflight.sh',import.meta.url),'utf8')
 assert.ok(launcher.includes('/usr/bin/sudo -n /usr/bin/unshare --net -- /usr/bin/env -u BASH_ENV -u ENV /bin/bash -p -c'))
 assert.ok(launcher.includes('/usr/sbin/ip link set lo up'))
  assert.ok(launcher.includes('uid="${SUDO_UID:?}"; gid="${SUDO_GID:?}"'))
  assert.ok(launcher.includes('[[ "$uid" =~ ^[1-9][0-9]*$ && "$gid" =~ ^[1-9][0-9]*$ && "$uid" == "$1" && "$gid" == "$2" ]]'))
 assert.ok(launcher.includes('--clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all --ambient-caps=-all /usr/bin/env -i'))
 assert.ok(launcher.includes('Chromium namespace or capability isolation failed'))
 assert.ok(launcher.includes('ip -6 route show default'))
 assert.ok(!launcher.includes('--no-sandbox'))
})

test('qualified real browser operators explicitly preserve Chromium sandbox',()=>{
 const sources=['guide-catch-up','download-cleanup-090-current','p01-production-route-mount','specialist-education-language']
 for(const name of sources){
  const source=readFileSync(new URL('./e2e/'+name+'.browser.mjs',import.meta.url),'utf8')
  assert.match(source,/chromiumSandbox:\s*(true|Boolean\(process\.env\.KINORA_CHROMIUM\))/)
 }
})

test('qualified browser socket scratch stays short and private while evidence remains bound',()=>{
 const launcher=readFileSync(new URL('./run-qualified-operator-preflight.sh',import.meta.url),'utf8')
 assert.ok(launcher.includes('browser_tmp="$(/usr/bin/mktemp -d /tmp/kinora-browser.XXXXXXXX)"'))
 assert.ok(launcher.includes('"HOME=$run/home" "TMPDIR=$browser_tmp"'))
 assert.ok(launcher.includes("trap '/usr/bin/rm -rf -- \"$browser_tmp\"' EXIT"))
})


test('qualified local hosted visual operators bind every compiled dist byte before browser launch',()=>{
 const launcher=readFileSync(new URL('./run-qualified-operator-preflight.sh',import.meta.url),'utf8')
 const manifest='find dist -type f -print0 | sort -z | xargs -0 -r sha256sum > "$run/hosted-ui/dist-SHA256SUMS.txt"'
 const nonempty='test -s "$run/hosted-ui/dist-SHA256SUMS.txt"'
 const build=launcher.indexOf('run_browser npm run build')
 const launch=launcher.indexOf('run_browser KINORA_VISUAL_EVIDENCE="$run/hosted-ui"')
 const check=launcher.indexOf('sha256sum --check --quiet "$run/hosted-ui/dist-SHA256SUMS.txt"')
 assert.ok(build>=0 && build<launcher.indexOf(manifest) && launcher.indexOf(manifest)<launcher.indexOf(nonempty) && launcher.indexOf(nonempty)<launcher.indexOf('for selected in') && launcher.indexOf('for selected in')<launch && launch<check)
})
