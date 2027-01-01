export class WebDriverTransportError extends Error {
  constructor(code, operation) { super(`WebDriver ${operation}: ${code}`); this.name = 'WebDriverTransportError'; this.code = code }
}
export class WebDriverCommandError extends Error {
  constructor(code, operation) { super(`WebDriver ${operation}: ${code}`); this.name = 'WebDriverCommandError'; this.code = code }
}
const safeCommandError = e => typeof e === 'string' && /^[a-z ]{1,64}$/.test(e) ? e : 'webdriver-command-error'
function operation(method, path) {
  if (method === 'DELETE') return 'session-delete'
  if (path === '/session') return 'session-create'
  if (path.endsWith('/execute/async')) return 'async-script'
  if (path.endsWith('/execute/sync')) return 'sync-script'
  if (path.endsWith('/screenshot')) return 'screenshot'
  return 'command'
}
export function createWebDriverTransport(base, fetchImpl = globalThis.fetch) {
  let poisoned = false, deletionAttempted = false
  const wd = async (method, path, body, options = {}) => {
    const op = operation(method, path)
    if (method === 'DELETE') {
      if (deletionAttempted) throw new WebDriverTransportError('DELETE_ALREADY_ATTEMPTED', op)
      deletionAttempted = true
    } else if (poisoned) throw new WebDriverTransportError('SESSION_POISONED', op)
    const defaults = {'session-create': 60000, 'session-delete': 5000, 'async-script': 125000, 'sync-script': 30000, screenshot: 15000, command: 30000}
    const ceiling = defaults[op]
    const budget = options.timeoutMs === undefined ? ceiling : Math.min(ceiling, Math.max(1, options.timeoutMs))
    const controller = new AbortController()
    let timer
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        poisoned = true
        reject(new WebDriverTransportError('DEADLINE_EXCEEDED', op))
        controller.abort()
      }, budget)
    })
    const request = async () => {
      const response = await fetchImpl(base + path, { method, headers: {'content-type':'application/json'}, body: body === undefined ? undefined : JSON.stringify(body), signal:controller.signal })
      const data = await response.json()
      if (!data || typeof data !== 'object' || !('value' in data)) throw new WebDriverTransportError('INVALID_RESPONSE', op)
      if (data.value?.error) throw new WebDriverCommandError(safeCommandError(data.value.error), op)
      if (!response.ok) throw new WebDriverTransportError('HTTP_FAILURE', op)
      return data.value
    }
    try { return await Promise.race([request(), deadline]) }
    catch (error) {
      if (error instanceof WebDriverCommandError && method !== 'DELETE') throw error
      poisoned = true
      if (error instanceof WebDriverTransportError || error instanceof WebDriverCommandError) throw error
      throw new WebDriverTransportError('TRANSPORT_FAILURE', op)
    } finally { clearTimeout(timer) }
  }
  return {wd, isPoisoned:()=>poisoned}
}
