import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {ISOLATED_FILE,SETUP_FILE,PREVIEW_REGULAR_WORKERS,verifyRelatedReport} from './related-test-plan.mjs'
import {fullPreviewPlan,previewPushCommit,readFullPreviewAuthority,GUIDE_FILE,PREVIEW_ORIGIN,selectFullPreviewGate} from './full-preview-test-plan.mjs'
const root=path.resolve('fixture-root')
const files=['src/A.test.ts',ISOLATED_FILE,'src/B.test.ts',GUIDE_FILE,SETUP_FILE]
const oid='a'.repeat(40),zero='0'.repeat(40),ref='refs/heads/components-preview'
const input=(commit=oid,remote=ref,local=ref)=>`${local} ${commit} ${remote} ${zero}\n`

test('full preview plan executes every discovered file once, isolates observed expensive files and caps regular preview workers',()=>{
  assert.equal(PREVIEW_REGULAR_WORKERS,2)
  const p=fullPreviewPlan(root,files)
  assert.deepEqual(p.files,[...files].sort())
  assert.deepEqual(p.groups,[{name:'settings-honesty-isolated',workers:1,files:[ISOLATED_FILE]},
    {name:'guide-flows-isolated',workers:1,files:[GUIDE_FILE]},
    {name:'setup-isolated',workers:1,files:[SETUP_FILE]},
    {name:'remaining-full',workers:2,files:['src/A.test.ts','src/B.test.ts']}])
  for(const bad of [[],[files[0]],files.filter(file=>file!==GUIDE_FILE),files.filter(file=>file!==SETUP_FILE),[...files,files[0]],[...files,'../outside.test.ts']])assert.throws(()=>fullPreviewPlan(root,bad))
  const row=name=>({name,status:'passed',assertionResults:[{status:'passed'}]})
  const report={success:true,numTotalTests:2,numPassedTests:2,testResults:[row(files[0]),row(files[2])]}
  assert.equal(verifyRelatedReport(root,p.groups[3].files,report),2)
  assert.throws(()=>verifyRelatedReport(root,p.groups[3].files,{...report,testResults:[row(files[0])]}))
  assert.throws(()=>verifyRelatedReport(root,p.groups[3].files,{...report,testResults:[row(files[0]),{...row(files[2]),assertionResults:[{status:'skipped'}]}]}))
})
test('push admission binds one exact preview ref and refuses unrelated or ambiguous refs',()=>{
  assert.equal(previewPushCommit(input()),oid)
  assert.equal(previewPushCommit(input(oid,ref,'HEAD')),oid)
  for(const bad of ['',input()+input(),input(oid,'refs/heads/main'),input(zero),input(oid,ref,'refs/tags/v0.7.0')])assert.throws(()=>previewPushCommit(bad))
})
test('real Git committed source authority refuses staged, unstaged, wrong-head and untracked changes',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kinora-full-preview-'))
  // No inherited hook-local Git routing (including alternate index).
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)))
  delete env.KINORA_ALLOW_UNTRACKED
  const git=args=>{
    const result=spawnSync('git',['-c','core.hooksPath='+path.join(root,'.git','fixture-no-hooks'),...args],{cwd:root,env,encoding:'utf8'})
    assert.equal(result.status,0,result.stderr);return result.stdout.trim()
  }
  try{
    git(['init','-q','-b','components-preview'])
    assert.equal(fs.realpathSync(git(['rev-parse','--show-toplevel'])),fs.realpathSync(root))
    fs.mkdirSync(path.join(root,'src'))
    fs.writeFileSync(path.join(root,'src/A.test.ts'),'export {}\n')
    git(['add','.'])
    git(['-c','user.name=Preview Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Fixture'])
    const commit=git(['rev-parse','HEAD'])
    const admitted=readFullPreviewAuthority(root,commit,env)
    assert.equal(admitted.indexTree,git(['rev-parse','HEAD^{tree}']))
    assert.throws(()=>readFullPreviewAuthority(root,oid,env),/differs from exact pushed commit/)
    fs.writeFileSync(path.join(root,'src/A.test.ts'),'export const changed=1\n')
    assert.throws(()=>readFullPreviewAuthority(root,commit,env),/Unstaged tracked/)
    git(['add','.'])
    assert.throws(()=>readFullPreviewAuthority(root,commit,env),/Staged tree differs/)
    git(['restore','--staged','--worktree','src/A.test.ts'])
    fs.writeFileSync(path.join(root,'src/late.test.ts'),'export {}\n')
    assert.throws(()=>readFullPreviewAuthority(root,commit,env),/Untracked files/)
    fs.unlinkSync(path.join(root,'src/late.test.ts'))
    assert.deepEqual(readFullPreviewAuthority(root,commit,env),admitted)
    git(['switch','-qc','unrelated'])
    assert.throws(()=>readFullPreviewAuthority(root,commit,env),/differs from exact pushed commit/)
  }finally{fs.rmSync(root,{recursive:true,force:true})}
})

test('real hook routes ordinary/nonpreview unchanged and refuses foreign/ambiguous preview origin',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kinora-preview-hook-'))
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)))
  const bin=path.join(root,'bin'),trace=path.join(root,'trace')
  const git=args=>{
    const result=spawnSync('git',args,{cwd:root,env,encoding:'utf8'})
    assert.equal(result.status,0,result.stderr);return result.stdout.trim()
  }
  const copy=relative=>{
    const file=path.join(root,relative)
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.copyFileSync(new URL('../'+relative,import.meta.url),file)
  }
  try{
    git(['init','-q','-b','components-preview'])
    assert.equal(fs.realpathSync(git(['rev-parse','--show-toplevel'])),fs.realpathSync(root))
    git(['remote','add','origin',PREVIEW_ORIGIN])
    copy('.githooks/pre-push');copy('scripts/full-preview-test-plan.mjs');copy('scripts/related-test-plan.mjs')
    fs.mkdirSync(bin);fs.mkdirSync(path.join(root,'src-tauri'))
    // Only fixture-local expensive gate commands are route-traced, not run.
    // Real hook, real Git config and real selection module are executed.
    // These traces never claim product tests passed.
    for(const command of ['node','npm','cargo']){
      const target=path.join(bin,command)
      fs.writeFileSync(target,'#!/usr/bin/env bash\n'+(command==='node'?
        'if [ "$1" = scripts/full-preview-test-plan.mjs ]; then exec "$KINORA_PREVIEW_FIXTURE_NODE" "$@"; fi\n':'')+
        'printf "%s:%s\\n" '+command+' "$*" >> "$KINORA_PREVIEW_FIXTURE_TRACE"\n')
      fs.chmodSync(target,0o700)
    }
    const fixtureEnv={...env,PATH:bin+path.delimiter+env.PATH,
      KINORA_PREVIEW_FIXTURE_NODE:process.execPath,KINORA_PREVIEW_FIXTURE_TRACE:trace}
    const hook=(refs,name,url)=>{
      fs.writeFileSync(trace,'')
      const result=spawnSync('bash',['.githooks/pre-push',name,url],{cwd:root,env:fixtureEnv,input:refs,encoding:'utf8'})
      return {status:result.status,error:result.error,log:fs.readFileSync(trace,'utf8')}
    }
    const assertNativeRoutes=log=>assert.deepEqual(log.split('\n').filter(line=>line.startsWith('cargo:')||line==='npm:run test:rust'),[
      'cargo:fmt --check','cargo:clippy --all-targets -- -D warnings','npm:run test:rust'])
    const ordinary=hook(input(oid,'refs/heads/other'),'somewhere','https://example.invalid/foreign.git')
    assert.equal(ordinary.status,0);assert.match(ordinary.log,/^npm:test$/m);assert.doesNotMatch(ordinary.log,/test-full-preview/);assertNativeRoutes(ordinary.log)
    const admitted=hook(input(),'origin',PREVIEW_ORIGIN)
    assert.equal(admitted.status,0);assert.match(admitted.log,/^node:scripts\/test-full-preview\.mjs origin /m);assert.doesNotMatch(admitted.log,/^npm:test$/m);assertNativeRoutes(admitted.log)
    for(const [refs,name,url] of [[input(),'foreign',PREVIEW_ORIGIN],[input(),'origin','https://example.invalid/foreign.git'],[input()+input(),'origin',PREVIEW_ORIGIN]]){
      const rejected=hook(refs,name,url)
      assert.notEqual(rejected.status,0);assert.equal(rejected.log,'')
    }
    git(['config','--add','remote.origin.pushurl','https://example.invalid/foreign.git'])
    const wrongPush=hook(input(),'origin',PREVIEW_ORIGIN)
    assert.notEqual(wrongPush.status,0);assert.equal(wrongPush.log,'')
    git(['config','--unset-all','remote.origin.pushurl'])
    git(['config','--add','remote.origin.url',PREVIEW_ORIGIN])
    const duplicate=hook(input(),'origin',PREVIEW_ORIGIN)
    assert.notEqual(duplicate.status,0);assert.equal(duplicate.log,'')
    git(['config','--unset-all','remote.origin.url'])
    git(['config','--add','remote.origin.url',PREVIEW_ORIGIN])
    git(['config','--add','url.https://example.invalid/.insteadOf','https://github.com/'])
    const rewritten=hook(input(),'origin',PREVIEW_ORIGIN)
    assert.notEqual(rewritten.status,0);assert.equal(rewritten.log,'')
    assert.equal(selectFullPreviewGate(root,input(oid,'refs/heads/other'),'foreign','foreign',env),'ordinary')
  }finally{fs.rmSync(root,{recursive:true,force:true})}
})
