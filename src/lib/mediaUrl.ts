export function isImgurUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.toLowerCase()
    return hostname === 'imgur.com' || hostname.endsWith('.imgur.com')
  } catch {
    return false
  }
}
