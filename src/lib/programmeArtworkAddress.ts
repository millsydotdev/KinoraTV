export function declaredProgrammeArtworkAddress(value?: string | null): string | undefined {
  if (!value) return undefined
  try {
    const parsed=new URL(value.trim())
    if (parsed.protocol!=='http:'&&parsed.protocol!=='https:') return value
    parsed.hash=''
    // Match the native guarded resolver's exact parsed host/path variant;
    // path text alone on another host is not a Sky programme identity.
    if (parsed.hostname==='images.metadata.sky.com' && parsed.pathname.startsWith('/pd-image/') && parsed.pathname.endsWith('/cover')) {
      parsed.pathname=parsed.pathname.slice(0,-'/cover'.length)+'/16-9'
    }
    return parsed.href
  } catch { /* existing authored/direct candidate paths remain unmodified */ }
  return value
}
