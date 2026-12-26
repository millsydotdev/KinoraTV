import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {canonicalOrigin,parsePush,parseChanges,planDevPush,runDevGate,reviewedPolicyPath,REVIEWED_BASE} from './pre-push-dev.mjs'
const origin='https://github.com/millsydotdev/KinoraTV.git',ref='refs/heads/v0.7.0'
const row=(head,base,l=ref,r=ref)=>l+' '+head+' '+r+' '+base+'\n'
function repository(t){
 const root=mkdtempSync(path.join(tmpdir(),'kinora-quick-push-'));t.after(()=>rmSync(root,{force:true,recursive:true}))
 const cleanEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)))
 const g=(...args)=>execFileSync('git',args,{cwd:root,env:cleanEnv,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
 const runGit=(cwd,args)=>{const result=spawnSync('git',args,{cwd,env:cleanEnv,encoding:'utf8',stdio:['ignore','pipe','pipe']});return result.status===0&&!result.error?result.stdout:null}
 const put=(f,v)=>{mkdirSync(path.dirname(path.join(root,f)),{recursive:true});writeFileSync(path.join(root,f),v)}
 g('init','-b','v0.7.0');g('config','user.name','Disposable Gate Test');g('config','user.email','gate@example.invalid');g('config','commit.gpgsign','false');g('config','core.hooksPath','/dev/null');g('remote','add','origin',origin)
 put('src/a.ts','export const a=1\n');g('add','.');g('commit','-m','base');const base=g('rev-parse','HEAD')
 put('src/a.ts','export const a=2\n');put('src/a.test.ts','// changed authored test\n');g('add','.');g('commit','-m','head');let head=g('rev-parse','HEAD')
 return{root,g,put,base,head,plan:(opts={})=>planDevPush({root,argv:['origin',origin],stdin:row(head,base),platform:'linux',runGit,...opts}),commit:(msg)=>{g('add','.');g('commit','-m',msg);head=g('rev-parse','HEAD');return head}}
}
test('canonical URL rejects credentials, host aliases, other repos and file paths',()=>{
 for(const url of [origin,'git@github.com:millsydotdev/KinoraTV.git','ssh://git@github.com/millsydotdev/kinoratv'])assert.equal(canonicalOrigin(url),true)
 for(const url of ['https://token@github.com/millsydotdev/KinoraTV.git','https://github.com.evil.invalid/millsydotdev/KinoraTV.git','https://github.com/other/KinoraTV.git','/tmp/repo','https://github.com/millsydotdev/KinoraTV.git?token=x'])assert.equal(canonicalOrigin(url),false)
})
test('strict stdin accepts only one existing same-name nonzero branch update',()=>{
 const a='a'.repeat(40),b='b'.repeat(40),z='0'.repeat(40)
 assert.deepEqual(parsePush(row(a,b)),{head:a,base:b})
 for(const r of ['',row(a,z),row(z,b),row(a,a),row(a,b,'HEAD',ref),row(a,b,ref,'refs/heads/main'),row(a,b,ref,'refs/tags/v0.7.0'),row(a,b)+row(a,b),row(a,b).replace(' ','  ')])assert.equal(parsePush(r),null)
 assert.deepEqual(parseChanges('M\0src/a.ts\0A\0src/a.test.ts\0'),[{status:'M',file:'src/a.ts'},{status:'A',file:'src/a.test.ts'}]);assert.equal(parseChanges('R100\0old\0new\0'),null)
})
test('real clean Git candidate yields changed test and source scope',t=>{
 const r=repository(t),p=r.plan();assert.equal(p.mode,'development');assert.equal(p.head,r.head);assert.equal(p.base,r.base);assert.deepEqual(p.direct,['src/a.test.ts']);assert.deepEqual(p.related,['src/a.ts']);assert.equal(p.native,false)
})
test('unauthorized branch creation denied; mixed refs, tag, alternate remote, local origin, dirty, detached and non-fast-forward all full',t=>{
 const r=repository(t)
 assert.equal(r.plan({stdin:row(r.head,'0'.repeat(40))}).mode,'deny')
 for(const opts of [{stdin:row(r.head,r.base)+row(r.head,r.base)},{stdin:row(r.head,r.base,ref,'refs/tags/v0.7.0')},{argv:['fork',origin]},{argv:['origin','/tmp/local']},{stdin:row(r.base,r.head)}])assert.equal(r.plan(opts).mode,'full')
 r.put('dirty.txt','dirty');assert.equal(r.plan().mode,'full');rmSync(path.join(r.root,'dirty.txt'));r.g('checkout','--detach');assert.equal(r.plan().mode,'full')
})
test('origin multiple push URLs and noncanonical fetch origin require full',t=>{
 const r=repository(t);r.g('remote','set-url','--add','--push','origin',origin);r.g('remote','set-url','--add','--push','origin','https://github.com/other/KinoraTV.git');assert.equal(r.plan().mode,'full')
})
test('arbitrary workflow policy change cannot use quick mode; skip CI directive blocks valid candidate',t=>{
 const r=repository(t);r.put('.github/workflows/ci.yml','unreviewed');const head=r.commit('policy');assert.equal(r.plan({stdin:row(head,r.base)}).mode,'full')
 r.put('src/a.ts','export const a=3');const skipped=r.commit('no ci [skip ci]');assert.equal(r.plan({stdin:row(skipped,r.base)}).mode,'deny')
})
test('changed native and paired CSS and maintained operator script classified explicitly',t=>{
 const r=repository(t);r.put('src-tauri/src/main.rs','fn main(){}');r.put('src/a.css','a{}');r.put('scripts/e2e/a.browser.mjs','export {}');const head=r.commit('native and css')
 const p=r.plan({stdin:row(head,r.base)});assert.equal(p.mode,'development');assert.equal(p.native,true);assert.deepEqual(p.syntax,['scripts/e2e/a.browser.mjs']);assert.deepEqual(p.related,['src/a.ts'])
})
test('dev command selection preserves local core checks, real build, native gates and timing-sensitive exact assertions; failure blocks',()=>{
 const p={head:'a'.repeat(40),base:'b'.repeat(40),native:true,direct:['src/screens/GuideFlows.test.tsx','src/a.test.ts'],related:['src/a.ts'],nodeTests:[],syntax:['scripts/e2e/a.browser.mjs']}
 const trace=[]
 assert.equal(runDevGate(p,'/tmp/repo',(_root,cmd,args,cwd)=>{trace.push({cmd,args,cwd});return true}),true)
 assert.ok(trace.some(c=>c.cmd==='npm'&&c.args.join(' ')==='run build'));assert.ok(trace.some(c=>c.cmd==='cargo'&&c.args.includes('clippy')));assert.ok(trace.some(c=>c.cmd==='npm'&&c.args.includes('test:rust')))
 const runs=trace.filter(c=>c.args[0]?.endsWith('vitest.mjs'));assert.equal(runs.length,2);assert.ok(runs[0].args.includes('/tmp/repo/src/screens/GuideFlows.test.tsx'));assert.ok(runs[1].args.includes('/tmp/repo/src/a.test.ts'))
 assert.ok(!trace.some(c=>c.cmd==='npm'&&c.args.join(' ')==='test'),'dev policy expressly delegates full npm test to hosted CI')
 assert.ok(trace.some(c=>c.args.join(' ')==='scripts/operator-preflight.mjs --range '+p.base+' '+p.head))
 assert.equal(runDevGate(p,'/tmp/repo',(_root,_cmd,args)=>args[0]!=='scripts/operator-preflight.mjs'),false,'operator gate failure blocks the push')
 const failed=[];assert.equal(runDevGate(p,'/tmp/repo',(_root,cmd,args)=>{failed.push(args);return args.join(' ')!=='run typecheck'}),false);assert.ok(!failed.some(a=>a.join(' ')==='run build'))
})

test('first reviewed policy-path exception cannot be reused on later remote heads',t=>{
 const r=repository(t)
 r.put('scripts/pre-push-dev.mjs','// authored fixture policy file')
 assert.equal(reviewedPolicyPath(r.root,'scripts/pre-push-dev.mjs',REVIEWED_BASE),true)
 assert.equal(reviewedPolicyPath(r.root,'scripts/pre-push-dev.mjs',r.base),false)
 assert.equal(reviewedPolicyPath(r.root,'scripts/arbitrary-new-policy.mjs',REVIEWED_BASE),false)
 const head=r.commit('future gate edit')
 assert.equal(r.plan({stdin:row(head,r.base)}).mode,'full')
})

test('skip CI denies canonical v0.7.0 update before dirty, detached, mixed or non-fast-forward full fallback',t=>{
 const r=repository(t)
 r.put('src/a.ts','export const a=99');const skipped=r.commit('skip CI [skip actions]')
 r.put('dirty.txt','dirty')
 assert.equal(r.plan({stdin:row(skipped,r.base)}).mode,'deny')
 rmSync(path.join(r.root,'dirty.txt'));r.g('checkout','--detach',skipped)
 assert.equal(r.plan({stdin:row(skipped,r.base)}).mode,'deny')
 assert.equal(r.plan({stdin:row(skipped,r.base)+row(r.head,r.base,ref,'refs/heads/main')}).mode,'deny')
 // Divergent remote tip: neither head descends from the other, but the
 // incoming skipped commit is still visible in the exact remote..local range.
 r.g('checkout','--detach',r.base);r.put('src/a.ts','export const a=77')
 const divergent=r.commit('divergent clean')
 assert.equal(r.plan({stdin:row(skipped,divergent)}).mode,'deny')
})
test('canonical dev range with unknown old object, malformed row, or new branch cannot pass fallback',t=>{
 const r=repository(t)
 assert.equal(r.plan({stdin:row(r.head,'9'.repeat(40))}).mode,'deny')
 assert.equal(r.plan({stdin:row(r.head,'0'.repeat(40))}).mode,'deny')
 assert.equal(r.plan({stdin:row(r.head,r.base).replace(' ','  ')}).mode,'deny')
 assert.equal(r.plan({stdin:row('0'.repeat(40),r.base,'(delete)',ref)}).mode,'full')
})
test('reviewed first-base policy exception requires regular file and exact non-self hash',t=>{
 const r=repository(t)
 r.put('.githooks/pre-push','arbitrary unreviewed hook')
 assert.equal(reviewedPolicyPath(r.root,'.githooks/pre-push',REVIEWED_BASE),false)
 r.put('nonpolicy.mjs','regular target')
 r.put('scripts/pre-push-dev.mjs','regular in-scope self file')
 assert.equal(reviewedPolicyPath(r.root,'scripts/pre-push-dev.mjs',REVIEWED_BASE),true)
 rmSync(path.join(r.root,'scripts/pre-push-dev.mjs'))
 symlinkSync('../nonpolicy.mjs',path.join(r.root,'scripts/pre-push-dev.mjs'))
 assert.equal(reviewedPolicyPath(r.root,'scripts/pre-push-dev.mjs',REVIEWED_BASE),false)
})
