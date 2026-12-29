import assert from 'node:assert/strict'
import {test} from 'node:test'
import {computedRoleMatches} from './reader-258.mjs'

test('Reader accepts WebKit image spelling only for an actual authored img element',()=>{
 assert.equal(computedRoleMatches('img','image','IMG'),true)
 assert.equal(computedRoleMatches('img','img','IMG'),true)
 assert.equal(computedRoleMatches('img','image','CANVAS','img'),true)
 assert.equal(computedRoleMatches('img','image','CANVAS'),false)
 assert.equal(computedRoleMatches('img','image','CANVAS','button'),false)
 assert.equal(computedRoleMatches('img','image','DIV'),false)
 assert.equal(computedRoleMatches('img','image','BUTTON'),false)
 assert.equal(computedRoleMatches('button','image','IMG'),false)
 assert.equal(computedRoleMatches('button','image','CANVAS','img'),false)
 assert.equal(computedRoleMatches('button','button','BUTTON'),true)
 assert.equal(computedRoleMatches('img','','IMG'),false)
})
