'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const platforms = Object.freeze({
  'linux-x64': { deb: /\.deb$/i, rpm: /\.rpm$/i, appimage: /\.AppImage$/i },
  'windows-x64': { msi: /\.msi$/i, nsis: /\.exe$/i },
  'macos-arm64': { dmg: /\.dmg$/i },
  'macos-x64': { dmg: /\.dmg$/i },
});
const receiptName = 'staging-platform.json';
const checksums = 'SHA256SUMS-staging.txt';
const safe = s => typeof s === 'string' && s.length > 0 && s.length <= 512 &&
  s.split('/').every(part => part !== '.' && part !== '..' &&
    /^[A-Za-z0-9][A-Za-z0-9 ._+-]*$/.test(part) && !/[. ]$/.test(part));
const MAX_ARTIFACT = 8 * 1024 * 1024 * 1024;
const identity = s => [s.dev,s.ino,s.size,s.mode,s.mtimeMs,s.ctimeMs];
function physical(file, directory = false) {
  const absolute=path.resolve(file);
  // Reject all symbolic/reparse aliases detectable by Node, including ancestors.
  // Windows realpath and lstat reject junctions rather than relying on O_NOFOLLOW.
  for(let current=absolute;;current=path.dirname(current)){
    const st=fs.lstatSync(current);
    assert(!st.isSymbolicLink(), 'Linked artifact path: '+current);
    if(current!==absolute) assert(st.isDirectory(),'Non-directory ancestor');
    if(path.dirname(current)===current)break;
  }
  const resolved=fs.realpathSync.native(absolute);
  const equal=process.platform==='win32'?resolved.toLowerCase()===absolute.toLowerCase():resolved===absolute;
  assert(equal, 'Aliased artifact path: '+file);
  const st=fs.lstatSync(absolute);
  assert(directory ? st.isDirectory() : st.isFile(), 'Non-regular artifact: '+file);
  return st;
}
function stream(file, output=null) {
  const before=physical(file);
  assert(before.size>0 && before.size<=MAX_ARTIFACT && before.nlink===1,'Artifact size or link bound');
  const fd=fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW??0) | (fs.constants.O_NONBLOCK??0));
  let dest=null;
  try{
    assert.deepEqual(identity(fs.fstatSync(fd)),identity(before),'Artifact changed before open');
    if(output!==null){
      physical(path.dirname(output),true);
      dest=fs.openSync(output,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL,0o600);
    }
    const hash=crypto.createHash('sha256'),buffer=Buffer.alloc(1024*1024);
    let total=0;
    for(let n;(n=fs.readSync(fd,buffer,0,Math.min(buffer.length,before.size-total+1),null))>0;){
      total+=n;assert(total<=before.size,'Artifact grew during read');hash.update(buffer.subarray(0,n));
      if(dest!==null){let written=0;while(written<n){const count=fs.writeSync(dest,buffer,written,n-written);assert(count>0);written+=count}}
    }
    assert.equal(total,before.size);assert.deepEqual(identity(fs.fstatSync(fd)),identity(before),'Artifact changed during read');
    assert.deepEqual(identity(physical(file)),identity(before),'Artifact replaced during read');
    return {bytes:total,sha256:hash.digest('hex')};
  }finally{if(dest!==null)fs.closeSync(dest);fs.closeSync(fd)}
}
const sha256=file=>stream(file).sha256;
function context(env=process.env){
  const value={runId:env.GITHUB_RUN_ID,runAttempt:env.GITHUB_RUN_ATTEMPT,sourceSha:env.GITHUB_SHA};
  assert(/^[1-9][0-9]{0,19}$/.test(value.runId??'')&&/^[1-9][0-9]{0,8}$/.test(value.runAttempt??'')&&/^[a-f0-9]{40}$/.test(value.sourceSha??''),'Missing exact workflow run/attempt/source identity');
  return value;
}
function artifactName(platform,ctx){return 'kinora-staging-'+ctx.runId+'-'+ctx.runAttempt+'-'+platform}
function architecture(platform,name){
  const tokens=[...name.matchAll(/(?:^|[_. -])(x86_64|amd64|aarch64|arm64|x64|i[3-6]86)(?=[_. -]|$)/gi)].map(m=>m[1].toLowerCase());
  const allowed=platform==='linux-x64'?['amd64','x86_64']:platform==='macos-arm64'?['aarch64']:['x64'];
  assert(tokens.length===1&&allowed.includes(tokens[0]),'Artifact architecture differs from matrix: '+name);
}
const updaterKeys={'linux-x64':'linux-x86_64','windows-x64':'windows-x86_64','macos-arm64':'darwin-aarch64','macos-x64':'darwin-x86_64'};
function updaterCandidate(platform,row){
  if(row.path.endsWith('.sig'))return false;
  return platform==='linux-x64'?row.family==='appimage'||row.family==='updater':
    platform==='windows-x64'?row.family==='nsis'||(row.family==='updater'&&/\.nsis\.zip$/i.test(row.path)):
    row.family==='updater';
}
function updaterPair(platform,rows){
  const candidates=rows.filter(row=>updaterCandidate(platform,row)&&rows.some(sig=>sig.path===row.path+'.sig'));
  assert.equal(candidates.length,1,'Expected one unambiguous signed updater pair: '+platform);
  return candidates[0];
}
const directoryIdentity=st=>[st.dev,st.ino,st.mode];
function checkDirectory(dir,owner){
  const actual=directoryIdentity(physical(dir,true));
  if(owner)assert.deepEqual(actual,owner,'Output directory owner changed: '+dir);
  return actual;
}
function absent(file){
  try{fs.lstatSync(file);throw new Error('Output already exists: '+file)}
  catch(error){if(error.code!=='ENOENT')throw error}
}
function fresh(dir) {
  const absolute=path.resolve(dir), parent=path.dirname(absolute);
  assert(safe(path.basename(absolute))&&absolute!==parent,'Unsafe output root');
  const parentOwner=checkDirectory(parent);
  // lstat (not existsSync) also detects dangling links. No creation until the
  // full existing parent path is physical and the exact output name absent.
  absent(absolute);checkDirectory(parent,parentOwner);
  fs.mkdirSync(absolute,{recursive:false});
  checkDirectory(parent,parentOwner);
  return checkDirectory(absolute);
}
function outputTarget(root,rel,rootOwner){
  assert(safe(rel),'Unsafe output path');
  const absolute=path.resolve(root), parts=rel.split('/');
  let parent=absolute,owner=checkDirectory(parent,rootOwner);
  // Never recursively mkdir. Validate each existing ancestor and its identity
  // before and after any single new physical child directory.
  for(const segment of parts.slice(0,-1)){
    checkDirectory(absolute,rootOwner);checkDirectory(parent,owner);
    const next=path.join(parent,segment);
    let exists=true;
    try{fs.lstatSync(next)}catch(error){if(error.code!=='ENOENT')throw error;exists=false}
    if(!exists){checkDirectory(parent,owner);absent(next);fs.mkdirSync(next,{recursive:false})}
    checkDirectory(parent,owner);
    owner=checkDirectory(next);parent=next;
  }
  checkDirectory(absolute,rootOwner);checkDirectory(parent,owner);
  const target=path.join(parent,parts.at(-1));
  assert.equal(path.relative(absolute,target).split(path.sep).join('/'),rel,'Output boundary changed');
  absent(target);return target;
}
function outputText(root,rel,rootOwner,content){
  const target=outputTarget(root,rel,rootOwner);
  fs.writeFileSync(target,content,{flag:'wx',mode:0o600});
  checkDirectory(root,rootOwner);
  assert.equal(readText(target),content,'Output receipt changed');
}
function walk(root, relative = '', skipBundles = false) {
  physical(path.join(root, relative), true);
  const rows = [];
  for (const name of fs.readdirSync(path.join(root, relative))) {
    const rel = relative ? relative+'/'+name : name;
    // Native .app is a directory, not a distributable staging asset; never descend.
    if (skipBundles && name.endsWith('.app')) continue;
    assert(safe(rel), 'Unsafe artifact path: '+rel);
    const file = path.join(root, rel), stat = fs.lstatSync(file);
    assert(!stat.isSymbolicLink(), 'Linked artifact: '+rel);
    if (stat.isDirectory()) rows.push(...walk(root, rel, skipBundles));
    else { physical(file); rows.push(rel); }
  }
  return rows;
}
function kind(platform, rel) {
  const family = rel.split('/')[0], name = path.posix.basename(rel);
  if (!/^kinora(?:[ _.-]|$)/i.test(name)) return null;
  const base = name.replace(/\.sig$/i, '');
  if (/\.sig$/i.test(name) && !name.endsWith('.sig')) throw new Error('Noncanonical signature suffix: '+rel);
  if (platforms[platform][family]?.test(base)) return family;
  if (platform === 'linux-x64' && family === 'appimage' && /\.AppImage\.tar\.gz$/i.test(base)) return 'updater';
  if (platform === 'windows-x64' && ((family === 'nsis' && /\.nsis\.zip$/i.test(base)) || (family === 'msi' && /\.msi\.zip$/i.test(base)))) return 'updater';
  if (platform.startsWith('macos-') && family === 'macos' && /\.app\.tar\.gz$/i.test(base)) return 'updater';
  return null;
}
function verifyRows(platform, mode, rows) {
  assert(Object.hasOwn(platforms, platform) && ['unsigned','signed'].includes(mode));
  assert(Array.isArray(rows) && rows.length > 0 && rows.length<=64, 'Empty or oversized artifact receipt');
  const paths = new Set();
  for (const row of rows) {
    assert(row && safe(row.path) && kind(platform,row.path) === row.family && row.family &&
      Number.isSafeInteger(row.bytes) && row.bytes > 0 && /^[a-f0-9]{64}$/.test(row.sha256), 'Invalid artifact row');
    architecture(platform,path.posix.basename(row.path).replace(/\.sig$/,''));
    const normalized = row.path.toLowerCase();
    assert(!paths.has(normalized), 'Duplicate artifact path: '+row.path);
    paths.add(normalized);
  }
  for (const family of Object.keys(platforms[platform]))
    assert(rows.some(row => row.family === family && !row.path.endsWith('.sig')), 'Missing bundle family: '+platform+'/'+family);
  const sigs = rows.filter(row => row.path.endsWith('.sig'));
  if (mode === 'unsigned') assert.equal(sigs.length,0,'Unsigned build contains signatures');
  else {
    for (const sig of sigs) assert(rows.some(row=>row.path===sig.path.slice(0,-4)), 'Orphan signature');
    updaterPair(platform,rows);
  }
}
function collect(bundle, output, platform, mode, ctx=context()) {
  assert(Object.hasOwn(platforms, platform) && ['unsigned','signed'].includes(mode));
  physical(bundle, true);
  const allowed = new Set([...Object.keys(platforms[platform]), ...(platform.startsWith('macos-') ? ['macos'] : [])]);
  const rows = [];
  for (const family of allowed) {
    const dir = path.join(bundle,family);
    if (!fs.existsSync(dir)) continue;
    for (const rel of walk(bundle,family,true)) {
      const type = kind(platform,rel);
      if (!type) continue;
      const file = path.join(bundle,rel);
      rows.push({path:rel,family:type,...stream(file)});
    }
  }
  rows.sort((a,b)=>a.path.localeCompare(b.path,'en'));
  verifyRows(platform,mode,rows);
  const rootOwner=fresh(output);
  for (const row of rows) {
    const target=outputTarget(output,row.path,rootOwner);
    assert.deepEqual(stream(path.join(bundle,row.path),target),{bytes:row.bytes,sha256:row.sha256});
    assert.deepEqual(stream(target),{bytes:row.bytes,sha256:row.sha256});
    checkDirectory(output,rootOwner);
  }
  outputText(output,receiptName,rootOwner,JSON.stringify({version:2,platform,mode,context:ctx,rows},null,2)+'\n');
}
function consolidate(input, output, mode, ctx=context()) {
  physical(input,true);
  const expected=Object.keys(platforms).map(platform=>artifactName(platform,ctx)).sort();
  assert.deepEqual(fs.readdirSync(input).sort(),expected,'Expected exactly four platform artifacts');
  const all=[], names=new Set();
  for (const platform of Object.keys(platforms)) {
    const root=path.join(input,artifactName(platform,ctx));
    physical(root,true);const receipt=path.join(root,receiptName);physical(receipt);
    const manifest=JSON.parse(readText(receipt));
    assert.equal(manifest.version,2);assert.equal(manifest.platform,platform);assert.equal(manifest.mode,mode);assert.deepEqual(manifest.context,ctx,'Wrong workflow run, attempt or source');
    assert.deepEqual(Object.keys(manifest).sort(),['context','mode','platform','rows','version']);
    assert(manifest.rows.every(row=>JSON.stringify(Object.keys(row).sort())===JSON.stringify(['bytes','family','path','sha256'])),'Unexpected artifact row fields');
    verifyRows(platform,mode,manifest.rows);
    assert.deepEqual(walk(root).sort(),[receiptName,...manifest.rows.map(row=>row.path)].sort(),'Artifact files differ from receipt');
    for (const row of manifest.rows) {
      const src=path.join(root,row.path), name=path.posix.basename(row.path);
      assert.equal(physical(src).size,row.bytes);assert.equal(sha256(src),row.sha256);
      assert(!names.has(name.toLowerCase()),'Flat artifact basename collision: '+name);
      names.add(name.toLowerCase());all.push({src,name,bytes:row.bytes,sha256:row.sha256,platform,path:row.path});
    }
  }
  const rootOwner=fresh(output);
  for (const row of all) {
    const dest=outputTarget(output,row.name,rootOwner);
    assert.deepEqual(stream(row.src,dest),{bytes:row.bytes,sha256:row.sha256});
    assert.deepEqual(stream(dest),{bytes:row.bytes,sha256:row.sha256});
    checkDirectory(output,rootOwner);
  }
  outputText(output,'staging-build-receipts.json',rootOwner,JSON.stringify({version:2,mode,context:ctx,platforms:Object.keys(platforms),rows:all.map(({src,...row})=>row)},null,2)+'\n');
}
function readText(file,limit=1024*1024){
  const before=physical(file);assert(before.size>0&&before.size<=limit&&before.nlink===1,'Receipt size/link bound');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
  try{
    assert.deepEqual(identity(fs.fstatSync(fd)),identity(before));
    const data=Buffer.alloc(before.size);let offset=0;
    while(offset<data.length){const n=fs.readSync(fd,data,offset,data.length-offset,null);assert(n>0);offset+=n}
    assert.equal(fs.readSync(fd,Buffer.alloc(1),0,1,null),0);
    assert.deepEqual(identity(fs.fstatSync(fd)),identity(before));assert.deepEqual(identity(physical(file)),identity(before));
    return data.toString('utf8');
  }finally{fs.closeSync(fd)}
}
function verifyLatest(output,ctx=context()){
  const receipt=JSON.parse(readText(path.join(output,'staging-build-receipts.json')));
  assert.equal(receipt.version,2);assert.equal(receipt.mode,'signed');assert.deepEqual(receipt.context,ctx);
  assert.deepEqual(receipt.platforms,Object.keys(platforms));
  const latest=JSON.parse(readText(path.join(output,'latest.json')));
  assert.deepEqual(Object.keys(latest.platforms).sort(),Object.values(updaterKeys).sort(),'Incorrect updater platforms');
  assert.equal(latest.build_commit,ctx.sourceSha.slice(0,8));
  assert.equal(latest.release_url,'https://github.com/millsydotdev/KinoraTV/releases/tag/staging-latest');
  assert(!Object.hasOwn(latest,'android'),'Unexpected Android updater');
  for(const platform of Object.keys(platforms)){
    const rows=receipt.rows.filter(row=>row.platform===platform).map(row=>({...row,family:kind(platform,row.path)}));
    verifyRows(platform,'signed',rows);
    for(const row of rows){assert.equal(row.name,path.posix.basename(row.path));assert.deepEqual(stream(path.join(output,row.name)),{bytes:row.bytes,sha256:row.sha256})}
    const pair=updaterPair(platform,rows);
    const sig=readText(path.join(output,pair.name+'.sig')).trim();
    assert.deepEqual(latest.platforms[updaterKeys[platform]],{url:'https://github.com/millsydotdev/KinoraTV/releases/download/staging-latest/'+pair.name,signature:sig},'Updater manifest does not match exact receipt');
  }
}
function finalHashes(output,ctx=context()) {
  const rootOwner=checkDirectory(output);
  const receipt=JSON.parse(readText(path.join(output,'staging-build-receipts.json')));
  assert.equal(receipt.version,2);assert.deepEqual(receipt.context,ctx);assert.deepEqual(receipt.platforms,Object.keys(platforms));
  // A receipt and its output directory can lose the same package together.
  // Recheck the platform contract even on unsigned runs without latest.json.
  assert(Array.isArray(receipt.rows),'Invalid consolidated artifact rows');
  const names=new Set();
  for(const row of receipt.rows){
    assert(row && Object.hasOwn(platforms,row.platform) && safe(row.path) &&
      row.name===path.posix.basename(row.path),'Invalid consolidated artifact identity');
    const name=row.name.toLowerCase();
    assert(!names.has(name),'Flat artifact basename collision: '+row.name);
    names.add(name);
  }
  for(const platform of Object.keys(platforms)){
    const rows=receipt.rows.filter(row=>row.platform===platform)
      .map(row=>({...row,family:kind(platform,row.path)}));
    verifyRows(platform,receipt.mode,rows);
  }
  const files=fs.readdirSync(output).sort();
  assert(!files.includes(checksums) && files.length>1,'Final output missing or stale checksum manifest');
  const latest=files.includes('latest.json');
  if(latest){assert.equal(receipt.mode,'signed');verifyLatest(output,ctx)}
  const expected=new Map(receipt.rows.map(row=>[row.name,row]));
  assert.equal(expected.size,receipt.rows.length);
  assert.deepEqual(files,[...expected.keys(),'staging-build-receipts.json',...(latest?['latest.json']:[])].sort(),'Final output contains unexpected/missing file');
  const rows=files.map(name=>{
    assert(safe(name) && !name.includes('/'));const file=path.join(output,name),actual=stream(file);
    if(expected.has(name)){const row=expected.get(name);assert.deepEqual(actual,{bytes:row.bytes,sha256:row.sha256},'Final artifact differs from receipt')}
    return actual.sha256+'  '+name;
  });
  outputText(output,checksums,rootOwner,rows.join('\n')+'\n');
}
module.exports={collect,consolidate,finalHashes,verifyLatest,platforms,context,artifactName};
if(require.main===module) {
  const [op,...args]=process.argv.slice(2);
  if(op==='collect'&&args.length===4) collect(...args);
  else if(op==='consolidate'&&args.length===3) consolidate(...args);
  else if(op==='verify-latest'&&args.length===1) verifyLatest(...args);
  else if(op==='hashes'&&args.length===1) finalHashes(...args);
  else throw new Error('Expected collect BUNDLE OUTPUT PLATFORM MODE, consolidate INPUT OUTPUT MODE, verify-latest OUTPUT, or hashes OUTPUT');
}
