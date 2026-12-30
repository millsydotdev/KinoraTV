import fs from 'node:fs'
import path from 'node:path'

function parseProcStat(text) {
  text = text.trim()
  const match = text.match(/^(\d+) \((.*)\) (.*)$/)
  if (!match) return null
  const tail = match[3].trim().split(/\s+/)
  const startTimeTicks = Number(tail[19])
  const parentPid = Number(tail[1])
  if (!Number.isInteger(startTimeTicks) || !Number.isInteger(parentPid)) return null
  return { pid: Number(match[1]), parentPid, process: match[2], startTimeTicks }
}

function descendantsOf(rows, rootPid) {
  const pids = new Set([rootPid])
  let changed = true
  while (changed) {
    changed = false
    for (const row of rows) {
      if (!pids.has(row.pid) && pids.has(row.parentPid)) {
        pids.add(row.pid)
        changed = true
      }
    }
  }
  pids.delete(rootPid)
  return pids
}

export function selectOwnedProcessTree(rows, launcher, executablePath, expectedAppRoot = null) {
  const unavailable = (reason) => ({ status: 'unavailable', reason, root: null, processes: [] })
  if (!Number.isInteger(launcher?.pid) || !Number.isInteger(launcher?.startTimeTicks)) {
    return unavailable('launcher identity was not supplied')
  }
  const launcherRow = rows.find((row) => row.pid === launcher.pid)
  if (!launcherRow) return unavailable('launcher exited before the process snapshot')
  if (launcherRow.startTimeTicks !== launcher.startTimeTicks) {
    return unavailable('launcher PID was reused after launch')
  }

  const launcherDescendants = descendantsOf(rows, launcher.pid)
  const appRoots = rows.filter((row) => launcherDescendants.has(row.pid) && row.executablePath === executablePath)
  if (appRoots.length === 0) return unavailable('launched executable is not a descendant of the native driver')
  if (appRoots.length !== 1) return unavailable('multiple launched-executable descendants make RSS ownership ambiguous')

  const root = appRoots[0]
  if (expectedAppRoot && (root.pid !== expectedAppRoot.pid || root.startTimeTicks !== expectedAppRoot.startTimeTicks)) {
    return unavailable('launched app exited or its PID was reused during the measurement')
  }
  const appDescendants = descendantsOf(rows, root.pid)
  const processes = rows.filter((row) => row.pid === root.pid || appDescendants.has(row.pid))
  return {
    status: 'owned',
    reason: null,
    launcher: { pid: launcher.pid, startTimeTicks: launcher.startTimeTicks },
    root: { pid: root.pid, startTimeTicks: root.startTimeTicks, executablePath: root.executablePath },
    processes,
  }
}

export function readOwnedProcessTree({ procRoot = '/proc', launcher, executablePath, expectedAppRoot = null, readFileSync = fs.readFileSync }) {
  const readStat = (pid) => {
    try { return parseProcStat(readFileSync(path.join(procRoot, String(pid), 'stat'), 'utf8')) } catch { return null }
  }
  const before = readStat(launcher?.pid)
  if (!before || before.startTimeTicks !== launcher.startTimeTicks) {
    return { status: 'unavailable', reason: before ? 'launcher PID was reused after launch' : 'launcher exited before the process snapshot', root: null, processes: [] }
  }

  let pids
  try { pids = fs.readdirSync(procRoot).filter((entry) => /^\d+$/.test(entry)) } catch {
    return { status: 'unavailable', reason: 'process table could not be read', root: null, processes: [] }
  }
  const rows = []
  for (const value of pids) {
    const stat = readStat(Number(value))
    if (!stat) continue
    let executablePath = null
    try { executablePath = fs.realpathSync(path.join(procRoot, value, 'exe')) } catch {}
    let rssBytes = null
    try {
      const status = readFileSync(path.join(procRoot, value, 'status'), 'utf8')
      const rss = status.match(/^VmRSS:\s+(\d+)\s+kB$/m)
      if (rss) rssBytes = Number(rss[1]) * 1024
    } catch {}
    const count = (folder) => { try { return fs.readdirSync(path.join(procRoot, value, folder)).length } catch { return null } }
    rows.push({
      pid: stat.pid,
      parentPid: stat.parentPid,
      startTimeTicks: stat.startTimeTicks,
      process: stat.process,
      executablePath,
      rssBytes,
      fdCount: count('fd'),
      threadCount: count('task'),
    })
  }
  const selected = selectOwnedProcessTree(rows, launcher, executablePath, expectedAppRoot)
  if (selected.status === 'owned') {
    for (const process of selected.processes) {
      const after = readStat(process.pid)
      if (!after || after.startTimeTicks !== process.startTimeTicks) {
        return { status: 'unavailable', reason: `process ${process.pid} exited or changed PID identity during the RSS sample`, root: null, processes: [] }
      }
      if (!Number.isFinite(process.rssBytes) || process.rssBytes <= 0) {
        return { status: 'unavailable', reason: `RSS could not be read for owned process ${process.pid}`, root: null, processes: [] }
      }
    }
    let finalRootExecutable = null
    try { finalRootExecutable = fs.realpathSync(path.join(procRoot, String(selected.root.pid), 'exe')) } catch {}
    if (finalRootExecutable !== executablePath) {
      return { status: 'unavailable', reason: `launched app process ${selected.root.pid} changed executable during the RSS sample`, root: null, processes: [] }
    }
  }
  const after = readStat(launcher.pid)
  if (!after || after.startTimeTicks !== launcher.startTimeTicks) {
    return { status: 'unavailable', reason: 'launcher exited or changed identity during the process snapshot', root: null, processes: [] }
  }
  return selected
}

export function readLauncherStartTime(procRoot, pid) {
  try {
    const stat = parseProcStat(fs.readFileSync(path.join(procRoot, String(pid), 'stat'), 'utf8'))
    return stat?.startTimeTicks ?? null
  } catch { return null }
}
