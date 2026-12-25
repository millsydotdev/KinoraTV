'use strict';
const { test }=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {identity,verifyEnvelope,parseApkSignerDigest,sameDebugApkSigner}=require('./android-update-verifier.cjs');
test('real disposable signing key authenticates exact envelope; wrong signer, bytes and metadata are refused',()=>{
 const first=crypto.generateKeyPairSync('rsa',{modulusLength:2048}),other=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
 const app=identity('remote','0.7.1'), digest={size:4,hash:crypto.createHash('sha256').update('data').digest('hex')}, certHash='a'.repeat(64);
 const payload=Buffer.from(['KINORA-ANDROID-UPDATE-1',app.packageName,app.versionName,String(app.versionCode),String(digest.size),digest.hash,app.apk,'direct','24','none',certHash,''].join('\n'));
 const sig=crypto.sign('sha256',payload,first.privateKey);
 const envelope=payload.toString('base64')+'\n'+sig.toString('base64')+'\n';
 verifyEnvelope(envelope,app,digest,certHash,first.publicKey);
 assert.throws(()=>verifyEnvelope(envelope,app,digest,certHash,other.publicKey),/signature/);
 assert.throws(()=>verifyEnvelope(envelope,app,{...digest,hash:'b'.repeat(64)},certHash,first.publicKey),/metadata/);
 assert.throws(()=>verifyEnvelope(envelope,identity('tv','0.7.1'),digest,certHash,first.publicKey),/metadata/);
 const forged=Buffer.from(payload.toString().replace('direct','store'));
 assert.throws(()=>verifyEnvelope(forged.toString('base64')+'\n'+sig.toString('base64'),app,digest,certHash,first.publicKey),/signature/);
 assert.throws(()=>verifyEnvelope(envelope,app,digest,'b'.repeat(64),first.publicKey),/metadata/);
});

test('conventional apksigner output from the actual debug job requires one full signer digest and exact direct/store equality',()=>{
 const actual='fbe19e9c46ff65909e327d20b5eba466b9d4e9afa8fc094064599f3149abde0f';
 const conventional='Signer #1 certificate DN: C=US, O=Android, CN=Android Debug\nSigner #1 certificate SHA-256 digest: '+actual+'\nSigner #1 certificate SHA-1 digest: f927f7c6202ba9550b5b8fe523625240c34e92b4\nSigner #1 certificate MD5 digest: 0217fb093e7f18b9a80310c2f07cc82d\n';
 assert.equal(parseApkSignerDigest(conventional),actual);
 assert.equal(sameDebugApkSigner(conventional,conventional.replaceAll('\n','\r\n')),actual);
 assert.throws(()=>sameDebugApkSigner(conventional,conventional.replace(actual,'b'.repeat(64))),/differs/);
 for(const invalid of ['',conventional.replace(actual,actual.slice(0,-1)),conventional.replace(actual,actual+'0'),conventional+conventional,conventional+'Signer #2 certificate SHA-256 digest: '+actual+'\n',conventional.replace('Signer #1 certificate SHA-256','Signer #2 certificate SHA-256')]){
  assert.throws(()=>parseApkSignerDigest(invalid),/one exact APK signing certificate/);
 }
});

test('Build Tools 37 V2 signer grammar accepts one exact certificate and rejects mixed or other scheme labels',()=>{
 const actual='5c916e85074d2308abbd4c0ac6f8f44ad24a512d33d5ca17a27a12e7b198f021';
 const v2='V2 Signer: certificate DN: CN=Android Debug, O=Android, C=US\nV2 Signer: certificate SHA-256 digest: '+actual+'\nV2 Signer: certificate SHA-1 digest: 6c97fc479922c7c61d364f02c1d72d6913384ff2\nV2 Signer: certificate MD5 digest: 9953ab0fe01a6b2ef95ab7a06c0b0b0e\n';
 const legacy='Signer #1 certificate SHA-256 digest: '+actual+'\n';
 assert.equal(parseApkSignerDigest(v2),actual);
 assert.equal(sameDebugApkSigner(v2,legacy),actual);
 assert.equal(sameDebugApkSigner(v2,v2.replaceAll('\n','\r\n')),actual);
 assert.throws(()=>sameDebugApkSigner(v2,v2.replace(actual,'b'.repeat(64))),/differs/);
 for(const invalid of [v2+v2,v2+legacy,legacy+'Source Stamp Signer certificate SHA-256 digest: '+actual+'\n',v2.replace('V2 Signer:','V3 Signer:').replace('V2 Signer: certificate SHA-256','V3 Signer: certificate SHA-256'),v2.replace(actual,actual+'0'),v2.replace(actual,actual.slice(1)),v2+'Signer #2 certificate SHA-256 digest: '+actual+'\n',legacy+'Unknown certificate SHA-256 digest: malformed\n']){
  assert.throws(()=>parseApkSignerDigest(invalid),/one exact APK signing certificate/);
 }
});
