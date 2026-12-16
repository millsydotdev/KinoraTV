// Dedicated D11 fixture only: bridge Tauri's command names to the browser's
// real fullscreen API. Never synthesize fullscreen or native window success.
export function installBrowserFullscreenIpc() {
  const entries = []
  Object.defineProperty(window, 'kinoraD11WindowTrace', { value: entries })
  const full = () => document.fullscreenElement === document.documentElement
  document.addEventListener('fullscreenchange', () => entries.push({ event: 'fullscreenchange', full: full() }))
  window.kinoraD11WindowInvoke = async (command, args) => {
    if (args?.label !== 'main') throw Error('D11 window label mismatch')
    if (command === 'plugin:window|is_fullscreen') {
      const current = full()
      entries.push({ command, full: current })
      return current
    }
    if (command !== 'plugin:window|set_fullscreen' || typeof args.value !== 'boolean') {
      throw Error('Unexpected D11 fullscreen command or value')
    }
    const intent = args.value
    const active = navigator.userActivation.isActive
    const before = full()
    entries.push({ command, intent, active, before })
    if (intent) {
      if (!active || before || !document.fullscreenEnabled) throw Error('D11 requires trusted browser activation and an available fullscreen path')
      await document.documentElement.requestFullscreen()
    } else {
      if (!before) throw Error('D11 exit must start in real fullscreen')
      await document.exitFullscreen()
    }
    if (full() !== intent) throw Error('The real browser rejected the D11 fullscreen transition')
    entries.push({ receipt: 'browser-fullscreen', full: full() })
    return null
  }
}

export function assertBrowserFullscreenReceipt(assert, entries) {
  const writes = entries.filter(entry => entry.intent !== undefined)
  assert.deepEqual(writes.map(({intent, before}) => ({intent,before})), [
    {intent:true,before:false},{intent:false,before:true},
  ], 'exact enter/exit requests against observed DOM state')
  assert.equal(writes[0].active, true, 'fullscreen was requested under trusted user activation')
  assert.deepEqual(entries.filter(entry => entry.receipt === 'browser-fullscreen').map(entry=>entry.full), [true,false])
  assert.deepEqual(entries.filter(entry => entry.event === 'fullscreenchange').map(entry=>entry.full), [true,false])
  const reads = entries.filter(entry => entry.command === 'plugin:window|is_fullscreen').map(entry=>entry.full)
  assert.ok(reads.includes(false) && reads.includes(true), 'IPC reads both actual DOM states, not a mock boolean')
  return entries
}
