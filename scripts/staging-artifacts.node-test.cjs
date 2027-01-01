'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {collect,consolidate,finalHashes,verifyLatest,platforms,artifactName}=require('./staging-artifacts.cjs');
const {execFileSync}=require('node:child_process');
const ctx={runId:'12345',runAttempt:'2',sourceSha:'b'.repeat(40)};
const outputName=platform=>artifactName(platform,ctx);
const signature=Buffer.from('untrusted comment: synthetic fixture; not a verified signature\ntrusted comment: synthetic fixture only\n').toString('base64');
const families={
 'linux-x64':['deb/Kinora_amd64.deb','rpm/Kinora_x86_64.rpm','appimage/Kinora_amd64.AppImage'],
 'windows-x64':['msi/nested/Kinora_x64.msi','nsis/Kinora_x64-setup.exe'],
 'macos-arm64':['dmg/Kinora_aarch64.dmg'],
 'macos-x64':['dmg/Kinora_x64.dmg'],
};
function fixture(t, signed=false) {
 const dir=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'kinora-staging-test-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const input=path.join(dir,'input');fs.mkdirSync(input);
 const bundle = platform=>path.join(dir,platform);
 function add(platform,rel,bytes='package:'+platform+'/'+rel) {
  const target=path.join(bundle(platform),rel);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);return target;
 }
 for(const [platform,rows] of Object.entries(families))for(const rel of rows)add(platform,rel);
 if(signed){
  for(const [platform,rel] of Object.entries({'linux-x64':'appimage/Kinora_amd64.AppImage','windows-x64':'nsis/Kinora_x64-setup.exe','macos-arm64':'macos/Kinora_aarch64.app.tar.gz','macos-x64':'macos/Kinora_x64.app.tar.gz'})){
   if(platform.startsWith('macos-'))add(platform,rel);add(platform,rel+'.sig',signature);
  }
 }
 const make=platform=>collect(bundle(platform),path.join(input,outputName(platform)),platform,signed?'signed':'unsigned',ctx);
 const makeAll=()=>Object.keys(platforms).forEach(make);
 return {dir,input,bundle,add,make,makeAll,out:path.join(dir,'out')};
}
test('four unsigned platform receipts, preserved nested paths, final freshly hashed files',t=>{
 const f=fixture(t);f.makeAll();consolidate(f.input,f.out,'unsigned',ctx);
 const receipt=JSON.parse(fs.readFileSync(path.join(f.out,'staging-build-receipts.json')));
 assert.deepEqual(receipt.platforms,Object.keys(platforms));
 assert(receipt.rows.some(row=>row.path==='msi/nested/Kinora_x64.msi'));
 finalHashes(f.out,ctx);
 const lines=fs.readFileSync(path.join(f.out,'SHA256SUMS-staging.txt'),'utf8').trimEnd().split('\n');
 assert.equal(lines.length,fs.readdirSync(f.out).length-1);
 for(const line of lines){const [hash,name]=line.split('  ');assert.equal(hash,crypto.createHash('sha256').update(fs.readFileSync(path.join(f.out,name))).digest('hex'))}
 assert.throws(()=>finalHashes(f.out,ctx),/stale/);
});
test('records and hashes every extra recognized package without treating it as a required family',t=>{
 const f=fixture(t),extraPath='deb/Kinora_amd64-secondary.deb';
 f.add('linux-x64',extraPath,'extra valid synthetic package');
 f.makeAll();consolidate(f.input,f.out,'unsigned',ctx);
 const receipt=JSON.parse(fs.readFileSync(path.join(f.out,'staging-build-receipts.json'),'utf8'));
 const debRows=receipt.rows.filter(row=>row.platform==='linux-x64'&&row.path.endsWith('.deb'));
 assert.equal(debRows.length,2);
 const extra=debRows.find(row=>row.path===extraPath);
 assert(extra);
 const outputName=path.posix.basename(extraPath);
 const bytes=fs.readFileSync(path.join(f.out,outputName));
 assert.equal(extra.name,outputName);
 assert.equal(extra.bytes,bytes.length);
 assert.equal(extra.sha256,crypto.createHash('sha256').update(bytes).digest('hex'));
 finalHashes(f.out,ctx);
 const sums=fs.readFileSync(path.join(f.out,'SHA256SUMS-staging.txt'),'utf8');
 assert(sums.includes(`${extra.sha256}  ${outputName}\n`));
});
test('final checksums refuse matching omissions from the consolidated receipt and directory',t=>{
 for(const signed of [false,true]){
  for(const [platform,required] of Object.entries(families))for(const rel of required){
   const f=fixture(t,signed);f.makeAll();consolidate(f.input,f.out,signed?'signed':'unsigned',ctx);
   const file=path.join(f.out,'staging-build-receipts.json');
   const receipt=JSON.parse(fs.readFileSync(file,'utf8'));
   const missing=receipt.rows.find(row=>row.platform===platform&&row.path===rel);
   assert(missing);
   const removed=receipt.rows.filter(row=>row.name===missing.name||row.name===missing.name+'.sig');
   for(const row of removed)fs.unlinkSync(path.join(f.out,row.name));
   receipt.rows=receipt.rows.filter(row=>!removed.includes(row));
   fs.writeFileSync(file,JSON.stringify(receipt));
   assert.throws(()=>finalHashes(f.out,ctx),/Missing bundle family|Empty or oversized artifact receipt/);
   assert(!fs.existsSync(path.join(f.out,'SHA256SUMS-staging.txt')));
  }
 }
});
test('final checksums refuse an undeclared platform even if its bytes and filename still match',t=>{
 const f=fixture(t);f.makeAll();consolidate(f.input,f.out,'unsigned',ctx);
 const file=path.join(f.out,'staging-build-receipts.json');
 const receipt=JSON.parse(fs.readFileSync(file,'utf8'));
 receipt.rows[0].platform='unlisted';
 fs.writeFileSync(file,JSON.stringify(receipt));
 assert.throws(()=>finalHashes(f.out,ctx),/Invalid consolidated artifact identity/);
 assert(!fs.existsSync(path.join(f.out,'SHA256SUMS-staging.txt')));
});
test('rejects empty files, missing family, unsigned signatures',t=>{
 const a=fixture(t);a.add('linux-x64','deb/Kinora_amd64.deb','');assert.throws(()=>a.make('linux-x64'),/Artifact size or link bound/);
 const b=fixture(t);fs.unlinkSync(path.join(b.bundle('windows-x64'),families['windows-x64'][0]));assert.throws(()=>b.make('windows-x64'),/Missing bundle family/);
 const c=fixture(t);c.add('linux-x64','appimage/Kinora_amd64.AppImage.sig');assert.throws(()=>c.make('linux-x64'),/Unsigned build/);
});
test('refuses missing platform, tampered bytes, undeclared file and case-folded flat collision before output',t=>{
 const a=fixture(t);a.make('linux-x64');assert.throws(()=>consolidate(a.input,a.out,'unsigned',ctx),/exactly four/);
 const b=fixture(t);b.makeAll();fs.appendFileSync(path.join(b.input,outputName('linux-x64'),families['linux-x64'][0]),'tamper');assert.throws(()=>consolidate(b.input,b.out,'unsigned',ctx));assert(!fs.existsSync(b.out));
 const c=fixture(t);c.makeAll();fs.writeFileSync(path.join(c.input,outputName('linux-x64'),'undeclared'),'extra');assert.throws(()=>consolidate(c.input,c.out,'unsigned',ctx),/differ from receipt/);
 const d=fixture(t);d.add('windows-x64','msi/other/kinora_x64.msi');d.makeAll();assert.throws(()=>consolidate(d.input,d.out,'unsigned',ctx),/basename collision/);assert(!fs.existsSync(d.out));
});
test('signed mode requires updater pairs for every platform and hashes generated manifest',t=>{
 const f=fixture(t,true);f.makeAll();consolidate(f.input,f.out,'signed',ctx);
 assert(!fs.existsSync(path.join(f.out,'latest.json')),'signed package consolidation alone does not create an updater feed');
 // Run the genuine repository generator and note renderer, with explicitly
 // synthetic eligible release metadata in a disposable copy. The current
 // development changelog is deliberately not changed or waived in publishing.
 const gen=path.join(f.dir,'generator');fs.mkdirSync(path.join(gen,'scripts'),{recursive:true});fs.mkdirSync(path.join(gen,'src/data'),{recursive:true});
 for(const name of ['generate-updater-manifest.cjs','updater-release-notes.cjs'])fs.copyFileSync(path.join(__dirname,name),path.join(gen,'scripts',name));
 fs.writeFileSync(path.join(gen,'package.json'),JSON.stringify({version:'9.9.9'}));
 const history=channel=>({schemaVersion:1,releases:[{version:'9.9.9',channel,title:'Synthetic fixture',summary:'Not a product release',entries:[{title:'Fixture',description:'Only automated test'}]}]});
 const changelog=path.join(gen,'src/data/changelog.json');
 fs.writeFileSync(changelog,JSON.stringify(history('development')));
 const args=[path.join(gen,'scripts/generate-updater-manifest.cjs'),'--dist-dir',f.out,'--tag','staging-latest'];
 const opts={env:{...process.env,GITHUB_SHA:ctx.sourceSha},stdio:'pipe'};
 assert.throws(()=>execFileSync(process.execPath,args,opts),/exact reviewed non-development release/);
 assert(!fs.existsSync(path.join(f.out,'latest.json')));
 fs.writeFileSync(changelog,JSON.stringify(history('prerelease')));
 execFileSync(process.execPath,args,opts);
 verifyLatest(f.out,ctx);finalHashes(f.out,ctx);
 assert.match(fs.readFileSync(path.join(f.out,'SHA256SUMS-staging.txt'),'utf8'),/  latest\.json/);
 const latestPath=path.join(f.out,'latest.json'), latest=JSON.parse(fs.readFileSync(latestPath));
 const old=latest.platforms['darwin-x86_64'];latest.platforms['darwin-x86_64']=latest.platforms['darwin-aarch64'];fs.writeFileSync(latestPath,JSON.stringify(latest));
 assert.throws(()=>verifyLatest(f.out,ctx),/does not match exact receipt/);
 latest.platforms['darwin-x86_64']=old;fs.writeFileSync(latestPath,JSON.stringify(latest));
 const stable=fs.readFileSync(latestPath);
 const duplicateA=path.join(f.out,'Kinora_amd64-first.AppImage.tar.gz');
 const duplicateB=path.join(f.out,'Kinora_amd64-second.AppImage.tar.gz');
 for(const duplicate of [duplicateA,duplicateB]){fs.writeFileSync(duplicate,'synthetic updater candidate');fs.writeFileSync(duplicate+'.sig',signature)}
 assert.throws(()=>execFileSync(process.execPath,args,opts),/Ambiguous updater assets matching/);
 assert.deepEqual(fs.readFileSync(latestPath),stable,'ambiguity must fail before replacing latest.json');
 for(const duplicate of [duplicateA,duplicateB]){fs.unlinkSync(duplicate);fs.unlinkSync(duplicate+'.sig')}
 const androidA=path.join(f.out,'KinoraTV_9.9.9_android-universal.apk');
 const androidB=path.join(f.out,'KinoraTV_9.9.8_android-universal.apk');
 fs.writeFileSync(androidA,'synthetic Android APK candidate A');fs.writeFileSync(androidB,'synthetic Android APK candidate B');
 assert.throws(()=>execFileSync(process.execPath,args,opts),/Ambiguous Android updater assets matching/);
 assert.deepEqual(fs.readFileSync(latestPath),stable,'Android ambiguity must fail before replacing latest.json');
 fs.unlinkSync(androidA);fs.unlinkSync(androidB);
 const bad=fixture(t,true);fs.unlinkSync(path.join(bad.bundle('macos-arm64'),'macos/Kinora_aarch64.app.tar.gz.sig'));assert.throws(()=>bad.make('macos-arm64'),/unambiguous signed updater pair/);
});
test('rejects tampered relative paths and mode mismatch',t=>{
 const f=fixture(t);f.makeAll();assert.throws(()=>consolidate(f.input,f.out,'signed',ctx));
 const p=path.join(f.input,outputName('linux-x64'),'staging-platform.json');const m=JSON.parse(fs.readFileSync(p));m.rows[0].path='../Kinora.AppImage';fs.writeFileSync(p,JSON.stringify(m));assert.throws(()=>consolidate(f.input,f.out,'unsigned',ctx),/Invalid artifact row/);
});
test('matrix architecture and duplicate updater pair, links, stale attempts refused',t=>{
 const a=fixture(t);fs.unlinkSync(path.join(a.bundle('macos-arm64'),families['macos-arm64'][0]));a.add('macos-arm64','dmg/Kinora_x64.dmg');
 assert.throws(()=>a.make('macos-arm64'),/architecture/);
 const b=fixture(t,true);b.add('linux-x64','appimage/Kinora_amd64.AppImage.tar.gz');b.add('linux-x64','appimage/Kinora_amd64.AppImage.tar.gz.sig',signature);
 assert.throws(()=>b.make('linux-x64'),/unambiguous/);
 const c=fixture(t);c.makeAll();const p=path.join(c.input,outputName('linux-x64'),'staging-platform.json');const m=JSON.parse(fs.readFileSync(p));m.context.runAttempt='1';fs.writeFileSync(p,JSON.stringify(m));
 assert.throws(()=>consolidate(c.input,c.out,'unsigned',ctx),/Wrong workflow run/);
 const d=fixture(t);const file=path.join(d.bundle('linux-x64'),families['linux-x64'][0]);fs.unlinkSync(file);
 if(process.platform!=='win32'){
  fs.symlinkSync(path.join(d.bundle('linux-x64'),families['linux-x64'][1]),file);
  assert.throws(()=>d.make('linux-x64'),/Linked artifact/);
  const e=fixture(t);e.makeAll();const link=path.join(e.dir,'alias');fs.symlinkSync(e.input,link,'dir');
  assert.throws(()=>consolidate(link,e.out,'unsigned',ctx),/Linked artifact/);
 }
 const g=fixture(t);const linkFile=path.join(g.bundle('linux-x64'),families['linux-x64'][0]);fs.unlinkSync(linkFile);
 fs.linkSync(path.join(g.bundle('linux-x64'),families['linux-x64'][1]),linkFile);
 assert.throws(()=>g.make('linux-x64'),/link bound/);
});
test('output parent and nested aliases refuse before creating outside directories or files',t=>{
 const f=fixture(t);f.makeAll();
 const outside=path.join(f.dir,'outside');fs.mkdirSync(outside);
 const alias=path.join(f.dir,'output-alias');
 fs.symlinkSync(outside,alias,process.platform==='win32'?'junction':'dir');
 assert.throws(()=>collect(f.bundle('linux-x64'),path.join(alias,'new-collect'),'linux-x64','unsigned',ctx),/Linked artifact path|Aliased artifact path/);
 assert.throws(()=>consolidate(f.input,path.join(alias,'new-consolidate'),'unsigned',ctx),/Linked artifact path|Aliased artifact path/);
 assert.deepEqual(fs.readdirSync(outside),[]);
 // Insert a pre-existing nested alias immediately after the real output root
 // is created. No recursive mkdir may create outside/nested before refusal.
 const target=path.join(f.dir,'nested-collect'),original=fs.mkdirSync;
 fs.mkdirSync=function(dir,...rest){
  const result=original.call(this,dir,...rest);
  if(path.resolve(dir)===target)fs.symlinkSync(outside,path.join(target,'msi'),process.platform==='win32'?'junction':'dir');
  return result;
 };
 try{
  assert.throws(()=>collect(f.bundle('windows-x64'),target,'windows-x64','unsigned',ctx),/Linked artifact path|Aliased artifact path/);
 }finally{fs.mkdirSync=original}
 assert.deepEqual(fs.readdirSync(outside),[]);
 if(process.platform!=='win32'){
  const dangling=path.join(f.dir,'dangling');
  fs.symlinkSync(path.join(f.dir,'not-created'),dangling,'dir');
  assert.throws(()=>collect(f.bundle('linux-x64'),dangling,'linux-x64','unsigned',ctx),/Output already exists/);
  assert(!fs.existsSync(path.join(f.dir,'not-created')));
 }
});
test('workflow gates guard both signing and writing; configured all-family matrix matches',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/staging.yml'),'utf8');
 assert.match(workflow,/dry_run:[\s\S]*?type: boolean\s+default: true/);
 const unsigned=workflow.split('- name: Build Unsigned Tauri Staging Package')[1].split('- name: Build Signed Tauri Staging Package')[0];
 assert.match(unsigned,/if: github\.event_name != 'workflow_dispatch' \|\| inputs\.dry_run != false/);assert.match(unsigned,/--no-sign/);assert(!unsigned.includes('secrets.'));
 const signed=workflow.split('- name: Build Signed Tauri Staging Package')[1].split('- name: Verify and collect platform artifacts')[0];
 assert.match(signed,/if: github\.event_name == 'workflow_dispatch' && inputs\.dry_run == false/);assert.match(signed,/test -n "\$TAURI_SIGNING_PRIVATE_KEY"/);
 const pub=workflow.split('  publish-staging:')[1];assert.match(pub,/needs: verify-staging\s+if: github\.event_name == 'workflow_dispatch' && inputs\.dry_run == false && needs\.verify-staging\.result == 'success'/);assert.match(pub,/contents: write/);
 assert(!workflow.split('  publish-staging:')[0].includes('contents: write'));
 assert.deepEqual([...workflow.matchAll(/- platform: '([^']+)'/g)].map(m=>m[1]),Object.keys(platforms));
});

test('signed staging publication keeps four-platform packages and omits the disabled updater feed',()=>{
 const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8').replaceAll('\r\n','\n');
 const workflow=read('.github/workflows/staging.yml');
 const [before,publish,...duplicates]=workflow.split('\n  publish-staging:');
 assert.equal(duplicates.length,0);
 assert.ok(publish);
 assert.doesNotMatch(before,/generate-updater-manifest|action-gh-release/);
 const commands=publish.split('\n').map(line=>line.trim()).filter(line=>
  /^node scripts\/(?:staging-artifacts|generate-updater-manifest)\.cjs\b/.test(line)||
  line.startsWith('uses: softprops/action-gh-release@'));
 assert.deepEqual(commands.slice(0,2),[
  'node scripts/staging-artifacts.cjs consolidate staging-artifacts staging-dist signed',
  'node scripts/staging-artifacts.cjs hashes staging-dist',
 ]);
 assert.equal(commands.length,3);
 assert.match(commands[2],/^uses: softprops\/action-gh-release@/);
 const release=publish.slice(publish.indexOf(commands[2]));
 assert.match(release,/^ +tag_name: staging-latest$/m);
 assert.match(release,/^ +prerelease: true$/m);
 assert.match(release,/^ +files: \|\n +staging-dist\/\*$/m);
 assert.doesNotMatch(publish,/generate-updater-manifest|verify-latest|latest\.json/);
 const updater=read('src-tauri/src/updater.rs');
 for(const [config,constant,feed] of [
  ['tauri.conf.json','DEFAULT_UPDATE_ENDPOINT','latest/download/latest.json'],
  ['tauri.staging.conf.json','STAGING_UPDATE_ENDPOINT','download/staging-latest/latest.json'],
 ]){
  const endpoint='https://github.com/millsydotdev/KinoraTV/releases/'+feed;
  const bundle=JSON.parse(read('src-tauri/'+config));
  assert.deepEqual(bundle.plugins.updater.endpoints,
   config==='tauri.staging.conf.json'?[]:[endpoint]);
  assert.equal(bundle.plugins.updater.requireSignedVersion,true);
  assert.equal(updater.match(new RegExp('pub const '+constant+': &str =\\s*"([^"]+)";'))?.[1],endpoint);
  if(config==='tauri.staging.conf.json')
   assert.match(updater,/pub fn updates_enabled\(self\) -> bool \{\s*self == Self::Production\s*\}/);
 }
 const guide=read('STAGING.md');
 assert.match(guide,/\*\*Updater Endpoint\*\*[^\n]*Disabled/);
 assert.match(guide,/does not generate or publish an updater `latest\.json` feed/);
});
