import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'

const hook=fileURLToPath(new URL('../.githooks/pre-push',import.meta.url))
const bash=spawnSync('bash',['-c','command -v bash'],{encoding:'utf8'})
assert.equal(bash.status,0,'The Bash hook requires Bash')
const shell=bash.stdout.trim()
assert.ok(path.isAbsolute(shell))
const baseline=[
 'node scripts/repo-guard.mjs --all --check-untracked',
 'npm run lint:markdown','npm run version:check','npm run changelog:validate','npm run typecheck',
]
const native=[
 'cargo fmt --check','cargo clippy --locked --all-targets -- -D warnings','npm run test:rust -- --locked',
]
const probe='node scripts/pre-push-dev.mjs origin /tmp/local'
const full=[probe,...baseline,...native,'npm test']

function exercise(t,{failure='',hasCargo=true,policyStatus=75}={}){
 const root=mkdtempSync(path.join(tmpdir(),'kinora-prepush-order-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 const bin=path.join(root,'bin'),trace=path.join(root,'trace')
 mkdirSync(bin);mkdirSync(path.join(root,'src-tauri'))
 writeFileSync(trace,'')
 const install=(name,body)=>writeFileSync(path.join(bin,name),'#!/bin/sh\n'+body+'\n',{mode:0o700})
 install('git','[ "$*" = "rev-parse --show-toplevel" ] || exit 91\nprintf "%s\\n" "$FAKE_REPO"')
 const script=name=>[
  'line="'+name+' $*"',
  'printf "%s\\n" "$line" >> "$TRACE"',
  name==='cargo'?'[ "$PWD" = "$FAKE_REPO/src-tauri" ] || exit 92':'[ "$PWD" = "$FAKE_REPO" ] || exit 93',
  name==='node'?'[ "$1" != "scripts/pre-push-dev.mjs" ] || exit "$POLICY_STATUS"':':',
  '[ "$line" != "$FAIL" ] || exit 47',
  'exit 0',
 ].join('\n')
 for(const name of ['node','npm',...(hasCargo?['cargo']:[])])install(name,script(name))
 const run=spawnSync(shell,['--noprofile','--norc',hook,'origin','/tmp/local'],{cwd:root,env:{PATH:bin,FAKE_REPO:root,TRACE:trace,FAIL:failure,POLICY_STATUS:String(policyStatus)},encoding:'utf8'})
 assert.ifError(run.error)
 return{status:run.status,lines:readFileSync(trace,'utf8').trim().split('\n').filter(Boolean),stdout:run.stdout,stderr:run.stderr}
}
test('all local checks run exactly once in fail-fast order and hosted CI remains required',t=>{
 const r=exercise(t)
 assert.equal(r.status,0);assert.deepEqual(r.lines,full)
 assert.match(r.stdout,/LOCAL PRE-PUSH GATE PASSED/)
 assert.match(r.stdout,/Full hosted CI remains required/)
})
for(const stage of [...baseline,...native,'npm test'])test('failure stops push at '+stage,t=>{
 const r=exercise(t,{failure:stage})
 assert.equal(r.status,47)
 assert.deepEqual(r.lines,full.slice(0,full.indexOf(stage)+1))
 assert.doesNotMatch(r.stdout,/LOCAL PRE-PUSH GATE PASSED|LOCAL CHECKS PASSED/)
 if(native.includes(stage))assert.ok(!r.lines.includes('npm test'),'avoid expensive duplicate frontend suite on failed Rust gate')
})
test('cargo absence executes frontend and honestly labels native untested',t=>{
 const r=exercise(t,{hasCargo:false})
 assert.equal(r.status,0);assert.deepEqual(r.lines,[probe,...baseline,'npm test'])
 assert.match(r.stdout,/NOT RUN: cargo not found/)
 assert.match(r.stdout,/LOCAL CHECKS PASSED; RUST NOT RUN/)
 assert.doesNotMatch(r.stdout,/LOCAL PRE-PUSH GATE PASSED/)
 assert.match(r.stdout,/Full hosted CI remains required/)
})

test('verified development policy success does not execute duplicated full shell gate',t=>{
 const r=exercise(t,{policyStatus:0})
 assert.equal(r.status,0);assert.deepEqual(r.lines,[probe])
})
test('development policy check failure blocks the push without full fallback',t=>{
 const r=exercise(t,{policyStatus:47})
 assert.equal(r.status,47);assert.deepEqual(r.lines,[probe])
})
