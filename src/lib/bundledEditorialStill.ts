/**
 * The sample catalogue owns these root-level bundled landscape stills. Do not
 * apply this rule to provider URLs, posters, logos, or user-supplied artwork.
 */
export function bundledEditorialStill(src?: string | null): string | undefined {
  return src && /^\/art\/[a-z0-9-]+\.jpg$/.test(src) ? src : undefined
}
