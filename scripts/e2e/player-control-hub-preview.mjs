export function resolvePlayerPreview({ origin, port = 4197 } = {}) {
  if (origin !== undefined) {
    let url
    try {
      url = new URL(origin)
    } catch {
      throw new Error('KINORA_E2E_ORIGIN must be a loopback HTTP preview URL')
    }
    const previewPort = Number(url.port)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' ||
        !Number.isInteger(previewPort) || previewPort < 1 || previewPort > 65535 ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('KINORA_E2E_ORIGIN must be a loopback HTTP preview URL')
    }
    return { origin: url.origin, owned: false, port: previewPort }
  }

  const previewPort = Number(port)
  if (!Number.isInteger(previewPort) || previewPort < 1 || previewPort > 65535) {
    throw new Error('KINORA_E2E_PORT must be a valid TCP port')
  }
  return { origin: `http://127.0.0.1:${previewPort}`, owned: true, port: previewPort }
}
