'use strict';
const { test }=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {identity,verifyEnvelope}=require('./android-update-verifier.cjs');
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
