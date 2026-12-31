const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

const root = path.resolve(__dirname, '../..')
const css = fs.readFileSync(path.join(root, 'src/screens/Player.css'), 'utf8')
const globalCss = fs.readFileSync(path.join(root, 'src/styles/global.css'), 'utf8')
const operator = fs.readFileSync(path.join(__dirname, 'player-control-hub.cdp.mjs'), 'utf8')
const familyMatrix = fs.readFileSync(path.join(__dirname, 'overlay-204-family-matrix.browser.mjs'), 'utf8')

test('Player drawer bounds preserve both safe insets and the 16px minimum gutter', () => {
  assert.match(globalCss, /\*,\s*\*::before,\s*\*::after\s*\{\s*box-sizing:\s*border-box;/)
  assert.match(css, /right:\s*max\(16px,\s*var\(--safe-right,\s*0px\)\);/)
  assert.match(css, /max-width:\s*calc\(100vw\s*-\s*max\(16px,\s*var\(--safe-left,\s*0px\)\)\s*-\s*max\(16px,\s*var\(--safe-right,\s*0px\)\)\);/)
  assert.match(css, /width:\s*392px;/)

  const geometry = (width, safeLeft, safeRight) => {
    const leftInset = Math.max(16, safeLeft)
    const rightInset = Math.max(16, safeRight)
    const drawerWidth = Math.min(392, width - leftInset - rightInset)
    return { left: width - rightInset - drawerWidth, right: width - rightInset, width: drawerWidth }
  }
  assert.deepEqual(geometry(375, 12, 18), { left: 16, right: 357, width: 341 })
  assert.deepEqual(geometry(375, 24, 28), { left: 24, right: 347, width: 323 })
  assert.deepEqual(geometry(1440, 0, 0), { left: 1032, right: 1424, width: 392 })
})

test('mounted Player operator retains asymmetric safe-inset browser coverage', () => {
  assert.match(operator, /label:\s*'375x812-asymmetric-safe-area'[^\n]*right:\s*28[^\n]*left:\s*24/)
  assert.match(operator, /drawer\.left\s*>=\s*geometry\.safeInsets\.left\s*-\s*0\.5\s*&&\s*geometry\.drawer\.right\s*<=\s*geometry\.viewport\.width\s*-\s*geometry\.safeInsets\.right\s*\+\s*0\.5/)
})

test('real Player producer and wrapper require both safe-area rows and the exact screenshot roster', () => {
  assert.match(operator, /const safeAreaCases = \[\]/)
  assert.match(operator, /safeAreaCases\.push\(\{ viewport: viewport\.label, requestedInsets, measuredInsets \}\)/)
  assert.match(operator, /cases: safeAreaCases, clearedInsets/)

  const start = familyMatrix.indexOf('assert.deepEqual(playerSafeAreaLine, ')
  const end = familyMatrix.indexOf(", 'Player receipt must", start)
  assert.ok(start >= 0 && end > start, 'family matrix must keep a strict actual receipt assertion')
  const expectedReceipt = JSON.parse(JSON.stringify(vm.runInNewContext(`(${familyMatrix.slice(start + 'assert.deepEqual(playerSafeAreaLine, '.length, end)})`)))
  assert.deepEqual(expectedReceipt, {
    overlayFamily: 'player-safe-area', classification: 'supported',
    cases: [
      { viewport: '375x812-safe-area', requestedInsets: { top: 42, right: 18, bottom: 28, left: 12 }, measuredInsets: { top: 42, right: 18, bottom: 28, left: 12 } },
      { viewport: '375x812-asymmetric-safe-area', requestedInsets: { top: 42, right: 28, bottom: 28, left: 24 }, measuredInsets: { top: 42, right: 28, bottom: 28, left: 24 } },
    ],
    clearedInsets: { top: 0, right: 0, bottom: 0, left: 0 },
  })

  const screenshotsStart = familyMatrix.indexOf('assert.deepEqual(playerScreenshots.map(item => item.file), [')
  const screenshotsEnd = familyMatrix.indexOf('\n])', screenshotsStart)
  assert.ok(screenshotsStart >= 0 && screenshotsEnd > screenshotsStart, 'family matrix must keep a strict screenshot receipt assertion')
  const screenshotLiteralStart = familyMatrix.indexOf('[', screenshotsStart)
  const screenshotNames = JSON.parse(JSON.stringify(vm.runInNewContext(`(${familyMatrix.slice(screenshotLiteralStart, screenshotsEnd + 2)})`)))
  assert.deepEqual(screenshotNames, [
    'player-control-hub-1024x768.png',
    'player-control-hub-1440x900.png',
    'player-control-hub-375x812-asymmetric-safe-area.png',
    'player-control-hub-375x812-safe-area.png',
    'player-control-hub-375x812.png',
    'player-control-hub-720x450.png',
    'player-control-hub-audio-375x812.png',
  ])
})
