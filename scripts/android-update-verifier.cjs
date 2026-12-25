'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { androidVersion, verifyBadging } = require('./android-version.cjs');
const MAX = 700*1024*1024;
function run(exe,args) { return execFileSync(exe,args,{encoding:'utf8',timeout:120_000,maxBuffer:16*1024*1024}); }
function identity(app,version) {
 const tv=app==='tv'; assert.ok(tv||app==='remote');
 const label=tv?'KinoraTV':'KinoraRemote', suffix=tv?'_android-universal':'_android';
 return {...androidVersion(version,app), label, apk:label+'_'+version+suffix+'.apk', aab:label+'_'+version+suffix+'.aab', sidecar:label+'_android-update.sig', abis:tv?['arm64-v8a','armeabi-v7a','x86','x86_64'].sort():[]};
}
function requireApkSize(file) {
 const size=fs.statSync(file).size;
 assert.ok(size>0&&size<=MAX,'Wrong APK size: '+size+' bytes; allowed 1..'+MAX);
 return size;
}
function hashFile(file) {
 const size=requireApkSize(file);
 const hash=crypto.createHash('sha256'); const fd=fs.openSync(file,'r');
 try { const buf=Buffer.alloc(64*1024); let n; while((n=fs.readSync(fd,buf,0,buf.length,null))>0)hash.update(buf.subarray(0,n)); }
 finally { fs.closeSync(fd); }
 return {size,hash:hash.digest('hex')};
}
function parseApkSignerDigest(output) {
 const digests=[];
 for(const raw of output.split(/\r?\n/)){
   const line=raw.trim();
   if(!/certificate SHA-256 digest/i.test(line))continue;
   const match=/^(?:Signer #1 |V2 Signer: )certificate SHA-256 digest: ([0-9a-f]{64})$/i.exec(line);
   assert.ok(match,'Expected one exact APK signing certificate');
   digests.push(match[1].toLowerCase());
 }
 assert.equal(digests.length,1,'Expected one exact APK signing certificate');
 return digests[0];
}
function sameDebugApkSigner(directOutput,storeOutput) {
 const direct=parseApkSignerDigest(directOutput),store=parseApkSignerDigest(storeOutput);
 assert.equal(store,direct,'Store debug APK signer differs from the direct debug APK signer');
 return direct;
}
function verifyStoreDebugApk(app,version,dir,storeApk,aapt,apksigner) {
 const expected=identity(app,version),direct=path.join(dir,expected.apk);
 inspectApk(storeApk,expected,aapt,'store');
 const signerSha256=sameDebugApkSigner(run(apksigner,['verify','--print-certs',direct]),run(apksigner,['verify','--print-certs',storeApk]));
 const directBytes=hashFile(direct),storeBytes=hashFile(storeApk);
 assert.notEqual(storeBytes.hash,directBytes.hash,'Store debug APK must be distinct from direct debug APK');
 const receipt={purpose:'CI disposable debug signature verification, not a release artifact',packageName:expected.packageName,versionName:expected.versionName,versionCode:expected.versionCode,signerSha256,directApk:{sha256:directBytes.hash,size:directBytes.size},storeApk:{sha256:storeBytes.hash,size:storeBytes.size},storeManifestAndAbiVerified:true};
 fs.writeFileSync(path.join(dir,expected.label+'_store-debug-apk-receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
 console.log('Verified actual store debug APK signer matches signed direct APK:',expected.packageName,version,signerSha256);
}
function verifyEnvelope(envelope,expected,apkDigest,certificateDigest,publicKey) {
 assert.ok(Buffer.byteLength(envelope)<=16384);
 const lines=envelope.trimEnd().split('\n'); assert.equal(lines.length,2);
 for(const line of lines)assert.match(line,/^[A-Za-z0-9+/]+={0,2}$/);
 const payload=Buffer.from(lines[0],'base64'), sig=Buffer.from(lines[1],'base64');
 assert.equal(payload.toString('base64'),lines[0]); assert.equal(sig.toString('base64'),lines[1]);
 assert.ok(crypto.verify('sha256',payload,publicKey,sig),'Invalid Android release manifest signature');
 const wanted=['KINORA-ANDROID-UPDATE-1',expected.packageName,expected.versionName,String(expected.versionCode),String(apkDigest.size),apkDigest.hash,expected.apk,'direct','24',expected.abis.length?expected.abis.join(','):'none',certificateDigest,''].join('\n');
 assert.equal(payload.toString('utf8'),wanted,'Signed Android release manifest metadata differs from actual APK');
}
function inspectApk(apk,expected,aapt,lane) {
 const size=fs.statSync(apk).size;
 console.log('Exact '+lane+' APK byte length: '+size+' (updater bound '+MAX+')');
 requireApkSize(apk);
 const badging=run(aapt,['dump','badging',apk]); verifyBadging(badging,expected);
 assert.match(badging,/^sdkVersion:'24'$/m);
 const dump=run(aapt,['dump','xmltree',apk,'AndroidManifest.xml']);
 const permission=/android\.permission\.REQUEST_INSTALL_PACKAGES/.test(dump);
 const provider=dump.includes(expected.packageName+'.kinora-updates')||dump.includes(expected.packageName+'.updateprovider');
 const receiver=dump.includes('io.github.millsydotdev.kinora.update.AndroidInstallReceipt');
 assert.equal(permission,lane==='direct'); assert.equal(receiver,lane==='direct'); assert.equal(provider,false);
 if(lane==='direct') {
   const lines=dump.split(/\r?\n/);
   const nameIndex=lines.findIndex(line=>line.includes('io.github.millsydotdev.kinora.update.AndroidInstallReceipt'));
   let start=nameIndex;
   while(start>=0&&!/^\s*E: receiver\b/.test(lines[start]))start--;
   assert.ok(start>=0,'Missing receiver XML element');
   const depth=lines[start].search(/\S/);
   let end=start+1;
   while(end<lines.length && !(/^\s*E: /.test(lines[end])&&lines[end].search(/\S/)<=depth))end++;
   const block=lines.slice(start,end).join('\n');
   assert.match(block,/android:exported[^\n]*\(type 0x12\)0x0/,'Direct session receiver must be nonexported');
 }
 const names=run('unzip',['-Z1',apk]).split(/\r?\n/).filter(Boolean);
 assert.equal(new Set(names).size,names.length);
 const abis=[...new Set(names.filter(x=>/^lib\/[^/]+\/[^/]+\.so$/.test(x)).map(x=>x.split('/')[1]))].sort();
 assert.deepEqual(abis,expected.abis);
}
function inspectAab(aab,expected,bundletool) {
 assert.ok(bundletool && fs.existsSync(bundletool),'Pinned bundletool required');
 const manifest=run('java',['-jar',bundletool,'dump','manifest','--bundle='+aab]);
 assert.ok(manifest.includes('package="'+expected.packageName+'"'));
 assert.ok(manifest.includes('android:versionCode="'+expected.versionCode+'"'));
 assert.ok(manifest.includes('android:versionName="'+expected.versionName+'"'));
 assert.ok(manifest.includes('android:minSdkVersion="24"'));
 assert.ok(!manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES')&&!manifest.includes(expected.packageName+'.kinora-updates')&&!manifest.includes(expected.packageName+'.updateprovider')&&!manifest.includes('io.github.millsydotdev.kinora.update.AndroidInstallReceipt'),'Store AAB contains the direct updater permission/provider');
 const names=run('unzip',['-Z1',aab]).split(/\r?\n/).filter(Boolean);
 const abis=[...new Set(names.filter(x=>/^base\/lib\/[^/]+\/[^/]+\.so$/.test(x)).map(x=>x.split('/')[2]))].sort();
 assert.deepEqual(abis,expected.abis);
}
function verifyRelease(dir,app,version,aapt,apksigner,bundletool,latest) {
 const expected=identity(app,version);
 const apk=path.join(dir,expected.apk),aab=path.join(dir,expected.aab),sidecar=path.join(dir,expected.sidecar);
 inspectApk(apk,expected,aapt,'direct'); inspectAab(aab,expected,bundletool);
 const signer=run(apksigner,['verify','--print-certs-pem',apk]);
 const certs=signer.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)||[];
 assert.equal(certs.length,1,'Expected single APK signing certificate');
 const exactDigest=parseApkSignerDigest(signer);
 const cert=new crypto.X509Certificate(certs[0]);
 const digest=crypto.createHash('sha256').update(cert.raw).digest('hex');
 assert.equal(digest,exactDigest,'APK PEM certificate differs from exact verified signer digest');
 const matchingAabs=fs.readdirSync(dir).filter(name=>name.startsWith(expected.label+'_')&&name.endsWith('.aab'));
 assert.deepEqual(matchingAabs,[expected.aab],'Expected one exact store AAB');
 run('java',[path.join(__dirname,'VerifyAndroidBundle.java'),aab,digest]);
 const apkDigest=hashFile(apk);
 verifyEnvelope(fs.readFileSync(sidecar,'utf8'),expected,apkDigest,digest,cert.publicKey);
 assert.equal(latest.sha256.toLowerCase(),apkDigest.hash);
 assert.equal(latest.url,'https://github.com/millsydotdev/KinoraTV/releases/download/v'+version+'/'+expected.apk);
 console.log('Verified signed direct Android sidecar, APK and store AAB:',expected.packageName,version);
}
function inspectCommand(app,version,lane,artifact,aapt,bundletool) {
 const expected=identity(app,version);
 if(artifact.endsWith('.aab')) {assert.equal(lane,'store'); inspectAab(artifact,expected,bundletool);}
 else inspectApk(artifact,expected,aapt,lane);
}
if(require.main===module) { const [app,version,lane,artifact,aapt,bundletool]=process.argv.slice(2); assert.ok(['direct','store'].includes(lane)); inspectCommand(app,version,lane,artifact,aapt,bundletool); }
module.exports={identity,verifyEnvelope,verifyRelease,inspectApk,inspectAab,parseApkSignerDigest,sameDebugApkSigner,verifyStoreDebugApk};
