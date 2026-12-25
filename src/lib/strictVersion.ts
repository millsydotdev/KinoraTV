// Release-tag grammar shared by native and Remote: optional single v/V,
// exact MAJOR.MINOR.PATCH with unsigned 32-bit core fields, SemVer identifiers.
const numeric = (value: string) => value.length > 0 && !/[^0-9]/.test(value)
const core = (value: string) => numeric(value) && (value.length === 1 || !value.startsWith('0'))
const identifier = (value: string) => value.length > 0 && !/[^0-9A-Za-z-]/.test(value)

export function normalizeReleaseVersion(raw: string): string | null {
  const value = raw.trim().replace(/^[vV]/, '')
  const match = /^([^+-]+)(?:-([^+]*))?(?:\+(.*))?$/.exec(value)
  if (!match) return null
  const [, base, pre, build] = match
  if (!base) return null
  const parts = base.split('.')
  if (parts.length !== 3 || parts.some(part => !core(part) || Number(part) > 4294967295)) return null
  const valid = (value: string, prerelease: boolean) => value.split('.').every(id =>
    identifier(id) && !(prerelease && numeric(id) && id.length > 1 && id.startsWith('0')))
  if (pre !== undefined && !valid(pre, true)) return null
  if (build !== undefined && !valid(build, false)) return null
  return value
}

export function releasePrerelease(raw: string): string | null | undefined {
  const value = normalizeReleaseVersion(raw)
  if (value === null) return undefined
  const withoutBuild = value.split('+')[0]!
  const dash = withoutBuild.indexOf('-')
  return dash < 0 ? null : withoutBuild.slice(dash + 1)
}
