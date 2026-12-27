import { createGunzip } from 'node:zlib'

// Read only the generated fixture prefix. Never inflate the full schedule in the driver.
export async function readFixtureStart(input) {
  const xml = createGunzip()
  input.on('error', (error) => xml.destroy(error))
  input.pipe(xml)
  let prefix = ''
  try {
    for await (const chunk of xml) {
      prefix += chunk.toString('ascii')
      if (prefix.length > 128 * 1024) break
      const start = prefix.indexOf('<programme ')
      if (start < 0 || !prefix.includes('</title>', start)) continue
      const match = /^<programme start="(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d) \+0000" stop="\d{14} \+0000" channel="ch\.0"><title>Show 0-0<\/title>/.exec(prefix.slice(start))
      if (!match) break
      const [, year, month, day, hour, minute, second] = match.map(Number)
      const origin = Date.UTC(year, month - 1, day, hour, minute, second)
      if (new Date(origin).toISOString().slice(0, 19).replace(/[-T:]/g, '') === match.slice(1).join('')) return origin
      break
    }
  } finally {
    input.destroy()
    xml.destroy()
  }
  throw new Error('Missing or invalid Guide fixture origin')
}

// Serialized into the WebView. Only counts and time boundaries leave the page.
export function evaluateGuideRows(rows, origin, now, offset) {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  const dayStart = day.setDate(day.getDate() + offset)
  const dayEnd = day.setDate(day.getDate() + 1)
  const seen = new Set()
  let cells = 0, invalid = 0, retained = 0, startsToday = 0
  for (const row of rows) {
    const match = /^Big Channel (\d+)$/.exec(row.name)
    if (!match || !row.cells.length) continue
    const channel = Number(match[1])
    if (!row.owner || channel >= 1000 || seen.has(channel)) { invalid++; continue }
    seen.add(channel)
    const slots = new Set()
    for (const cell of row.cells) {
      if (cell.retained) { retained++; continue }
      const start = Number(cell.pid.slice(cell.pid.lastIndexOf('@') + 1))
      const slot = (start - origin) / 5400000
      if (cell.pid !== row.owner + '@' + start || !Number.isInteger(slot) || slot < 0 || slot >= 136 ||
          cell.title !== 'Show ' + channel + '-' + (136 * channel + slot) || slots.has(slot) ||
          start >= dayEnd || start + 5400000 <= dayStart) {
        invalid++
        continue
      }
      slots.add(slot)
      cells++
      if (start >= dayStart) startsToday++
    }
  }
  return { dayStart, dayEnd, rows: seen.size, cells, invalid, retained, startsToday,
    ready: seen.size >= 15 && startsToday > 0 && !invalid && !retained }
}

export function guideProofExpression(origin, offset) {
  if (!Number.isSafeInteger(origin) || ![0, 1].includes(offset)) throw new Error('Invalid Guide fixture bounds')
  return `(${evaluateGuideRows})([...document.querySelectorAll('.guide-scroll .guide-row[aria-rowindex]')].map(row => ({
    name: row.querySelector('.guide-channel-name strong')?.title ?? '',
    owner: row.id.startsWith('guide-row-') ? row.id.slice(10) : '',
    cells: [...row.querySelectorAll('button.prog[data-pid]')].map(cell => ({
      title: cell.querySelector('.prog-title')?.textContent.trim() ?? '',
      pid: cell.dataset.pid, retained: cell.classList.contains('is-retained')
    }))
  })), ${origin}, Date.now(), ${offset})`
}
