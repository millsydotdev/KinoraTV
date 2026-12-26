import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {existsSync,readFileSync,lstatSync,realpathSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {SERIAL_FILES} from './frontend-test-plan.mjs'

const ROOT=fileURLToPath(new URL('../',import.meta.url))
const REF='refs/heads/v0.7.0'
const FULL=75
export const REVIEWED_BASE='43ffb9d6f99f8816b541cb163ae93b772dc84510'
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
// Exact reviewed historical cumulative policy, not a blanket allowlist.
const reviewed={
 '.githooks/pre-push':'f415ef0e719d6854210d087def561ff30bf20d013df440e80d61fa3e33dfa665',
 'scripts/pre-push-order.node-test.mjs':'9553bfd8863df07ed1bb2bb2a14559d32591c6bba789551abda3f600b39f4884',
 'scripts/pre-push-dev.node-test.mjs':'fd5f773214ebaf535ba4f26ec94b94a7012ed59ed537399bd51bd60521d37e27',
 'scripts/ci-local.sh':'1986b8a2448f0f9fb077bd3b640d6ac0a899181e25065ba80a326a9f80b30255',
 '.githooks/pre-commit':'1a8dc82284626d209c2e070d422a19829662a086fbb16cc2ddcd0701fd1cde90',
 '.github/workflows/ci.yml':'1357d9c2ac50c09fb7696094f304c6628659902f1625e677deeabd565d051ef3',
 '.github/workflows/docker.yml':'d4c3c9dbe3598537e5db495fa4a32f675f7e8662a3b0c0436100aa2c7899ecfc',
 '.github/workflows/release.yml':'3a25cd1510668cf8bc901d07851e0059532c514da33b2eddc589352d3007462a',
 '.github/workflows/staging.yml':'f7bce3e90ab63f39417ba04a3e4577acd3117e96790c4bcc21e1638c8de4a091',
 'package.json':'30506f793d12bd90f34763f7dd0837a2423fc024a1db6748129a5b483bec777f',
 'package-lock.json':'328b89d614e433bfd468d5eea0badc8c6f77a7bcb19a7487cb7e9200557739c2',
 'scripts/frontend-test-plan.mjs':'fb75161f828e4297e452ba5c88cb2de87a37b98b62337e57c05148b3d45bf228',
 'scripts/frontend-test-plan.node-test.mjs':'0930892a9cf98c1e2bc03f0906904a80341af8e28a348d9de04612a7d2bd968d',
 'scripts/test-frontend.mjs':'2edeec2a180b79901452ec1b7c5a2dc7f9820716bcb3c050153521fc0b2b980e',
 'scripts/quality-gate.sh':'13d377c311dd974cdf00afe7fc913f691c1fdf889c443e10ad2b0c88bba289ee',
 'scripts/draft-changelog.cjs':'791e3c441996446b311c26f6f58844165f68618ee4ac302ee8b00e61196540a1',
 'scripts/draft-changelog.node-test.cjs':'2f979aaaad8a7bb36f9c6f968e7bcdbdc14d75f9efedc7e30faabcfd79967c8f',
 'scripts/generate-changelog.cjs':'6228a4c45ce1aeeee15a2ee67a3b93015afcc29e7a83dbe05b1eb73ece582b7c',
 'scripts/generate-changelog.node-test.cjs':'616f7410fea6cff93e6884244241dd4993617346eb1f2290f27e7a323feb16c2',
 'scripts/native-smoke/ci.sh':'f1bbe7fab4e2018f34e49f5b7ba431811f1d0f65fd7e20162c6e75208c57920b',
 'scripts/native-smoke/cli.test.mjs':'1772b69b7282c9a5bafd9e579da24e49ee3c141f7a9eec83de68b7c725922ef6',
 'scripts/native-smoke/run.sh':'0cf403aab16b86d61d40c4412e165153e8e05f7c6a4a696ce57c0f0f69973ec1',
 'scripts/third-party-notices.py':'f4df97e3296f64f903f4109bc477240c3d2c525df17424b34710beb890f77767',
 'scripts/validate-version.cjs':'67f56a3dd8e6e86aeb4e1481097d34febdad923d84492b86d227b069391b90d0',
 'scripts/version-guard.node-test.cjs':'77e1646c818abc9506f72cc1950dc5b127170c8800c219ca831fa48afe7f0514'
}
const isPolicy=f=>f.startsWith('.github/')||f.startsWith('.githooks/')||/^(package(?:-lock)?\.json|(?:vite|vitest|tsconfig)[^/]*\.(?:json|[cm]?js|ts)|scripts\/(ci-local\.sh|quality-gate\.sh|(?:test-frontend|frontend-test-plan|pre-push-)[^/]+))$/.test(f)||/^scripts\/(?:repo-guard\.mjs|validate-version\.cjs|version-guard\.node-test\.cjs|generate-changelog(?:\.node-test)?\.cjs|draft-changelog(?:\.node-test)?\.cjs|install-hooks\.cjs|third-party-notices\.py|native-smoke\/.*)$/.test(f)||/^scripts\/(?:operator-preflight(?:\.node-test)?\.mjs|run-qualified-operator-preflight\.sh)$/.test(f)||f==='Dockerfile'||f==='docker-compose.yml'||f.startsWith('docker/')||f.startsWith('packaging/')
const full=reason=>({mode:'full',reason})
const deny=reason=>({mode:'deny',reason})
export function canonicalOrigin(value){
 if(typeof value!=='string')return false
 // Exact canonical GitHub repo. No userinfo/token-bearing URLs, redirects,
 // alternate hosts/ports, query or fragment; fallback to full when uncertain.
 return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)millsydotdev\/kinoratv(?:\.git)?$/i.test(value)
}
export function parsePush(stdin){
 if(typeof stdin!=='string'||stdin.length>4096)return null
 const rows=stdin.endsWith('\n')?stdin.slice(0,-1).split('\n'):[];if(rows.length!==1)return null
 const m=rows[0].match(/^(\S+) ([0-9a-f]{40}|[0-9a-f]{64}) (\S+) ([0-9a-f]{40}|[0-9a-f]{64})$/)
 if(!m||m[1]!==REF||m[3]!==REF||m[2].length!==m[4].length||/^0+$/.test(m[2])||/^0+$/.test(m[4])||m[2]===m[4])return null
 return {head:m[2],base:m[4]}
}
export function reviewedPolicyPath(root,f,base){
 if(base!==REVIEWED_BASE)return false
 try{
  const absolute=path.resolve(root,f)
  // The path and every parent inside this checkout must be ordinary;
  // never trust the bytes of a symlink, including a same-hash target.
  if(!lstatSync(absolute).isFile()||realpathSync(absolute)!==path.resolve(realpathSync(root),f))return false
  // This self file cannot contain its own cryptographic digest. Its exact
  // artifact is bound by the independent reviewed first-base patch receipt.
  if(f==='scripts/pre-push-dev.mjs')return true
  if(!Object.hasOwn(reviewed,f))return false
  return hash(readFileSync(absolute))===reviewed[f]
 }catch{return false}
}
export function scanCanonicalDevCI(stdin,g){
 if(typeof stdin!=='string'||stdin.length>1024*1024)return deny('Cannot inspect canonical push refs for mandatory hosted CI')
 if(stdin==='')return null
 if(!stdin.endsWith('\n'))return deny('Malformed canonical push refs')
 for(const line of stdin.slice(0,-1).split('\n')){
  const m=line.match(/^(\S+) ([0-9a-f]{40}|[0-9a-f]{64}) (\S+) ([0-9a-f]{40}|[0-9a-f]{64})$/)
  if(!m||m[2].length!==m[4].length)return deny('Malformed canonical push refs')
  if(m[3]!==REF)continue
  const head=m[2],base=m[4]
  if(/^0+$/.test(head)){
   if(m[1]!=='(delete)'||/^0+$/.test(base))return deny('Malformed canonical development branch deletion')
   continue // No newly pushed commit; ordinary full local path is unchanged.
  }
  if(/^0+$/.test(base))return deny('New canonical v0.7.0 branch is not authorized by the existing-branch push policy')
  const messages=g('log','--format=%B',base+'..'+head)
  if(messages===null)return deny('Cannot inspect canonical development commit range for mandatory hosted CI')
  if(/\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]|skip-checks\s*:\s*true/i.test(messages))return deny('A pushed commit asks GitHub to skip CI; mandatory hosted CI would not run')
 }
 return null
}
function git(root,args){
 const r=spawnSync('git',args,{cwd:root,env:{...process.env,GIT_NO_REPLACE_OBJECTS:'1'},encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']})
 return r.status===0&&!r.error?r.stdout:null
}
export function parseChanges(raw){
 if(typeof raw!=='string'||!raw.endsWith('\0'))return null
 const fields=raw.slice(0,-1).split('\0')
 if(fields.length%2)return null
 const changes=[]
 for(let i=0;i<fields.length;i+=2){
  const [status,file]=[fields[i],fields[i+1]]
  if(!/^[AMDT]$/.test(status)||!file||file.startsWith('/')||file.split('/').includes('..'))return null
  changes.push({status,file})
 }
 return changes
}
export function planDevPush({root=ROOT,argv,stdin,platform=process.platform,runGit=git}){
 if(argv.length!==2||argv[0]!=='origin'||!canonicalOrigin(argv[1]))return full('not canonical origin')
 const g=(...a)=>runGit(root,a)
 // Refusal to skip hosted CI applies before *any* ordinary/full fallback.
 // A mixed, detached, dirty or non-fast-forward push is not exempt.
 const denied=scanCanonicalDevCI(stdin,g);if(denied)return denied
 if(platform==='win32')return full('POSIX scope unavailable')
 const refs=parsePush(stdin);if(!refs)return full('not exactly one existing v0.7.0 update')
 const urls=g('remote','get-url','--push','--all','origin'),fetchUrls=g('remote','get-url','--all','origin')
 if(urls?.trimEnd()!==argv[1]||!canonicalOrigin(fetchUrls?.trimEnd()))return full('origin URL is not singular/canonical')
 if(g('symbolic-ref','-q','HEAD')?.trim()!==REF||g('rev-parse','HEAD')?.trim()!==refs.head)return full('pushed commit is not current owner branch HEAD')
 if(g('status','--porcelain=v1','--untracked-files=all','-z')!=='')return full('worktree not exact clean source')
 if(g('merge-base','--is-ancestor',refs.base,refs.head)===null)return full('remote base unavailable or non-fast-forward')
 const changes=parseChanges(g('diff','--name-status','-z','--no-renames',refs.base,refs.head))
 if(!changes?.length)return full('changed inventory unavailable')
 for(const {status,file} of changes){
  if(isPolicy(file)&&(status==='D'||status==='T'||!reviewedPolicyPath(root,file,refs.base)))return full('unreviewed policy/config path: '+file)
 }
 const native=changes.some(({file})=>file.startsWith('src-tauri/'))
 const direct=[],related=[],syntax=[],nodeTests=[]
 for(const {status,file} of changes){
  if(status==='D'||status==='T')continue
  if(/^src\/.*\.(test|spec)\.tsx?$/.test(file))direct.push(file)
  else if(/^src\/.*\.tsx?$/.test(file))related.push(file)
  else if(/^src\/.*\.css$/.test(file)){
   const stem=file.slice(0,-4)
   for(const suffix of ['.tsx','.ts'])if(existsSync(path.join(root,stem+suffix))){related.push(stem+suffix);break}
  }else if(file==='src/data/changelog.json')related.push('src/lib/changelog.ts')
  else if(/^scripts\/.*(?:\.node-test\.|\.test\.)[cm]?js$/.test(file))nodeTests.push(file)
  else if(/^scripts\/.*\.[cm]?js$/.test(file))syntax.push(file)
 }
 // Changed tests are bounded local regression scope; when absent, use dependency
 // related tests for surviving source inputs. Full matrix always deferred to CI.
 const unique=xs=>[...new Set(xs)].sort()
 return{mode:'development',...refs,native,direct:unique(direct),related:unique(related),syntax:unique(syntax),nodeTests:unique(nodeTests),changed:changes.length}
}
function execute(root,cmd,args,cwd=root){
 const r=spawnSync(cmd,args,{cwd,stdio:'inherit',env:args[0]?.endsWith('/vitest.mjs')?{...process.env,CI:'true'}:process.env})
 if(r.error||r.status!==0){console.error('Local development check failed:',cmd,args[0]??'',r.error?.message??r.status??r.signal);return false}
 return true
}
export function runDevGate(plan,root=ROOT,exec=execute){
 const run=(cmd,args,cwd)=>exec(root,cmd,args,cwd)
 const npm=(...args)=>run('npm',args)
 const node=(...args)=>run(process.execPath,args)
 console.log('KINORA DEVELOPMENT PREFLIGHT ONLY: origin/v0.7.0 exact commit '+plan.head)
 console.log('Full hosted CI remains mandatory and must pass for this SHA. No sign-off, merge, release or promotion yet.')
 if(!node('scripts/repo-guard.mjs','--all','--check-untracked')||!npm('run','lint:markdown')||!npm('run','version:check')||!npm('run','changelog:validate')||!npm('run','typecheck'))return false
 if(plan.native){
  console.log('Changed native paths: local Rust format, Clippy and full Rust tests')
  if(!run('cargo',['fmt','--check'],path.join(root,'src-tauri'))||!run('cargo',['clippy','--locked','--all-targets','--','-D','warnings'],path.join(root,'src-tauri'))||!npm('run','test:rust','--','--locked'))return false
 }else console.log('Native unit checks deferred to full hosted CI (no changed src-tauri paths)')
 if(!npm('run','build'))return false
 for(const f of plan.syntax)if(!node('--check',f))return false
 const fixed=['scripts/version-guard.node-test.cjs','scripts/frontend-test-plan.node-test.mjs','scripts/pre-push-order.node-test.mjs','scripts/pre-push-dev.node-test.mjs']
 const nodeTests=[...new Set([...fixed,...plan.nodeTests])].sort()
 if(!node('--test','--test-concurrency=1',...nodeTests))return false
 const vitest=path.join(root,'node_modules/vitest/vitest.mjs')
 const serial=new Set(SERIAL_FILES),opts=['--maxWorkers=1','--reporter=dot']
 if(plan.direct.length){
  console.log('Local Vitest scope: '+plan.direct.length+' changed test files; full related/inventory matrix in hosted CI')
  for(const f of plan.direct.filter(f=>serial.has(f)))if(!node(vitest,'run',...opts,path.resolve(root,f)))return false
  const remainder=plan.direct.filter(f=>!serial.has(f))
  if(remainder.length&&!node(vitest,'run',...opts,...remainder.map(f=>path.resolve(root,f))))return false
 }else if(plan.related.length){
  console.log('Local Vitest scope: related tests for '+plan.related.length+' changed source inputs; full inventory in hosted CI')
  if(!node(vitest,'related','--run',...opts,...plan.related.map(f=>path.resolve(root,f))))return false
 }else console.log('No directly changed or surviving related TS test inputs selected; full frontend suite pending hosted CI')
 if(!node('scripts/operator-preflight.mjs','--range',plan.base,plan.head))return false
 console.log('LOCAL DEVELOPMENT PREFLIGHT PASSED; FULL HOSTED CI STILL REQUIRED FOR EXACT SHA '+plan.head)
 return true
}
export function main(argv=process.argv.slice(2)){
 if(process.stdin.isTTY){console.log('Full local gate: no Git pre-push stdin');return FULL}
 let stdin
 try{stdin=readFileSync(0,'utf8')}catch{
  if(argv.length===2&&argv[0]==='origin'&&canonicalOrigin(argv[1])){console.error('Cannot read canonical push refs for mandatory hosted CI');return 1}
  return FULL
 }
 const plan=planDevPush({argv,stdin})
 if(plan.mode==='deny'){console.error(plan.reason);return 1}
 if(plan.mode==='full'){console.log('Full local gate: '+plan.reason);return FULL}
 return runDevGate(plan)?0:1
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=main()
