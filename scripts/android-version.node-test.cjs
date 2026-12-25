'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { androidVersion, verifyBadging } = require('./android-version.cjs');
test('existing per-application stable numbering is preserved', () => {
  assert.deepEqual(androidVersion('0.7.0','tv'), { packageName:'io.github.millsydotdev.kinora', versionName:'0.7.0', versionCode:7000 });
  assert.deepEqual(androidVersion('0.7.0','remote'), { packageName:'io.github.millsydotdev.kinora.remote', versionName:'0.7.0', versionCode:700 });
  assert.equal(androidVersion('0.6.2','tv').versionCode,6002);
  assert.equal(androidVersion('0.6.2','remote').versionCode,602); // arithmetic, not historical installed evidence
  assert.equal(androidVersion('2099.999.999','tv').versionCode,2099999999);
  assert.equal(androidVersion('2100.0.0','tv').versionCode,2100000000);
});
test('no collision, malformed authority or prerelease fallback', () => {
  for(const version of ['0.0.0','0.07.0','0.7','0.7.0.1','0.7.0-rc.1','0.7.0+build','0.7.0\n','v0.7.0','-1.0.0','2100.0.1','0.1000.0','0.0.1000']) assert.throws(()=>androidVersion(version,'tv'));
  for(const version of ['0.100.0','0.0.100','210001.0.0']) assert.throws(()=>androidVersion(version,'remote'));
  assert.throws(()=>androidVersion('0.7.0','toString'));
  assert(androidVersion('0.99.99','remote').versionCode < androidVersion('1.0.0','remote').versionCode);
});
test('aapt package, name and code must match exactly', () => {
  const expected=androidVersion('0.7.0','tv');
  const valid="package: name='io.github.millsydotdev.kinora' versionCode='7000' versionName='0.7.0' platformBuildVersionName='37'\nsdkVersion:'24'";
  assert.equal(verifyBadging(valid,expected),expected);
  for(const bad of [valid.replace("name='io.github.millsydotdev.kinora'","name='io.github.millsydotdev.kinora.remote'"),valid.replace("versionCode='7000'","versionCode='700'"),valid.replace("versionName='0.7.0'","versionName='0.6.2'"),valid.replace("versionCode='7000'","versionCode='07000'"),valid.replace("versionCode='7000'",""),valid+"\n"+valid,valid.replace("versionName='0.7.0'","versionName='0.7.0' versionName='0.7.0'")]) assert.throws(()=>verifyBadging(bad,expected));
});
