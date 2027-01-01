import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readOwnedProcessTree, selectOwnedProcessTree } from './owned-process-tree.mjs'

const launcher = { pid: 10, startTimeTicks: 1000 }
const appPath = '/tmp/kinora-fixture'
const row = (pid, parentPid, process, executablePath, startTimeTicks = pid * 100) => ({
  pid, parentPid, process, executablePath, startTimeTicks, rssBytes: pid * 1024,
})

test('owned tree includes the launched app and its children, excluding unrelated same-name processes', () => {
  const result = selectOwnedProcessTree([
    row(10, 1, 'tauri-driver', '/usr/bin/tauri-driver', 1000),
    row(11, 10, 'kinora', appPath, 1100),
    row(12, 11, 'WebKitWebProcess', '/usr/lib/webkit-process', 1200),
    row(20, 1, 'kinora', appPath, 2000),
    row(21, 20, 'WebKitWebProcess', '/usr/lib/webkit-process', 2100),
  ], launcher, appPath)

  assert.equal(result.status, 'owned')
  assert.equal(result.root.pid, 11)
  assert.deepEqual(result.processes.map(({ pid }) => pid), [11, 12])
})

test('launcher PID reuse fails closed even if the replacement has the same name', () => {
  const result = selectOwnedProcessTree([
    row(10, 1, 'tauri-driver', '/usr/bin/tauri-driver', 9999),
    row(11, 10, 'kinora', appPath, 1100),
  ], launcher, appPath)

  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /reused/)
  assert.deepEqual(result.processes, [])
})

test('launcher exit or cleanup fails closed without retaining old process samples', () => {
  const result = selectOwnedProcessTree([row(11, 10, 'kinora', appPath, 1100)], launcher, appPath)
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /exited/)
  assert.deepEqual(result.processes, [])
})

test('app PID reuse under the same launcher fails closed after its original process exits', () => {
  const originalApp = { pid: 11, startTimeTicks: 1100 }
  const result = selectOwnedProcessTree([
    row(10, 1, 'tauri-driver', '/usr/bin/tauri-driver', 1000),
    row(11, 10, 'kinora', appPath, 9999),
  ], launcher, appPath, originalApp)
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /PID was reused/)
  assert.deepEqual(result.processes, [])
})

test('a same-binary process outside the launcher descendant tree is not attributable', () => {
  const result = selectOwnedProcessTree([
    row(10, 1, 'tauri-driver', '/usr/bin/tauri-driver', 1000),
    row(20, 1, 'kinora', appPath, 2000),
  ], launcher, appPath)
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /not a descendant/)
})

test('app exit while the driver is still alive fails closed instead of reusing another RSS tree', () => {
  const result = selectOwnedProcessTree([
    row(10, 1, 'tauri-driver', '/usr/bin/tauri-driver', 1000),
    row(20, 1, 'kinora', appPath, 2000),
    row(21, 20, 'WebKitWebProcess', '/usr/lib/webkit-process', 2100),
  ], launcher, appPath)
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /not a descendant/)
  assert.deepEqual(result.processes, [])
})

test('multiple matching app descendants fail closed as ambiguous', () => {
  const result = selectOwnedProcessTree([
    row(10, 1, 'tauri-driver', '/usr/bin/tauri-driver', 1000),
    row(11, 10, 'kinora', appPath, 1100),
    row(12, 10, 'kinora', appPath, 1200),
  ], launcher, appPath)
  assert.equal(result.status, 'unavailable')
  assert.match(result.reason, /ambiguous/)
})

function makeProcFixture({ appRss = '123 kB', mutateAppAfterStatus = false, mutateAppExecutableAfterStatus = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'kinora-proc-tree-'))
  const appExecutable = join(root, 'kinora-bin')
  const driverExecutable = join(root, 'tauri-driver-bin')
  const webkitExecutable = join(root, 'webkit-bin')
  const replacementExecutable = join(root, 'replacement-bin')
  for (const executable of [appExecutable, driverExecutable, webkitExecutable, replacementExecutable]) writeFileSync(executable, 'fixture')
  const stat = (pid, parentPid, process, startTimeTicks) => {
    const fields = Array(20).fill('0')
    fields[0] = 'S'
    fields[1] = String(parentPid)
    fields[19] = String(startTimeTicks)
    return `${pid} (${process}) ${fields.join(' ')}\n`
  }
  const entry = (pid, parentPid, process, startTimeTicks, executable, rss) => {
    const directory = join(root, String(pid))
    mkdirSync(join(directory, 'fd'), { recursive: true })
    mkdirSync(join(directory, 'task'), { recursive: true })
    writeFileSync(join(directory, 'stat'), stat(pid, parentPid, process, startTimeTicks))
    writeFileSync(join(directory, 'status'), rss === null ? 'Name:\tfixture\n' : `Name:\tfixture\nVmRSS:\t${rss}\n`)
    symlinkSync(executable, join(directory, 'exe'))
    return directory
  }
  const driver = entry(10, 1, 'tauri-driver', 1000, driverExecutable, '10 kB')
  const app = entry(11, 10, 'kinora', 1100, appExecutable, appRss)
  entry(12, 11, 'WebKitWebProcess', 1200, webkitExecutable, '55 kB')
  let changed = false
  const readFileSync = (file, encoding) => {
    const value = fs.readFileSync(file, encoding)
    if (mutateAppAfterStatus && !changed && file === join(app, 'status')) {
      changed = true
      writeFileSync(join(app, 'stat'), stat(11, 10, 'kinora', 9999))
    }
    if (mutateAppExecutableAfterStatus && !changed && file === join(app, 'status')) {
      changed = true
      fs.unlinkSync(join(app, 'exe'))
      symlinkSync(replacementExecutable, join(app, 'exe'))
    }
    return value
  }
  return {
    root,
    appExecutable,
    launcher: { pid: 10, startTimeTicks: 1000 },
    readFileSync,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

test('real proc reader rejects an app PID reused while RSS is being sampled', () => {
  const fixture = makeProcFixture({ mutateAppAfterStatus: true })
  try {
    const result = readOwnedProcessTree({
      procRoot: fixture.root,
      launcher: fixture.launcher,
      executablePath: fixture.appExecutable,
      readFileSync: fixture.readFileSync,
    })
    assert.equal(result.status, 'unavailable')
    assert.match(result.reason, /changed PID identity/)
    assert.deepEqual(result.processes, [])
  } finally { fixture.cleanup() }
})

test('real proc reader rejects missing RSS instead of treating it as zero', () => {
  const fixture = makeProcFixture({ appRss: null })
  try {
    const result = readOwnedProcessTree({
      procRoot: fixture.root,
      launcher: fixture.launcher,
      executablePath: fixture.appExecutable,
    })
    assert.equal(result.status, 'unavailable')
    assert.match(result.reason, /RSS could not be read/)
    assert.deepEqual(result.processes, [])
  } finally { fixture.cleanup() }
})

test('real proc reader rejects app execve identity changes during RSS sampling', () => {
  const fixture = makeProcFixture({ mutateAppExecutableAfterStatus: true })
  try {
    const result = readOwnedProcessTree({
      procRoot: fixture.root,
      launcher: fixture.launcher,
      executablePath: fixture.appExecutable,
      readFileSync: fixture.readFileSync,
    })
    assert.equal(result.status, 'unavailable')
    assert.match(result.reason, /changed executable/)
    assert.deepEqual(result.processes, [])
  } finally { fixture.cleanup() }
})
