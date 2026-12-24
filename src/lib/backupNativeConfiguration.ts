import { dvrGetBackupConfiguration, getLocalLibraries, inNativeShell, loadSources, parseSavedSource, parseSavedGuide, parseSavedMapping, parseSavedXtreamSource, type SavedState } from './native'
import type { KinoraBackupPayload } from './encryptedBackup'
import { isCredentialSafeLogoUrl } from '../state/playlists'

/** Reject partial/unknown native configuration rather than exporting false empty data. */
export async function readAuthoritativeBackupSources(): Promise<SavedState> {
  let loaded: Awaited<ReturnType<typeof loadSources>>
  try { loaded = await loadSources({ receiptOnly: true }) } catch { throw new Error('Saved sources could not be read. No vault file was created. Check storage and retry.') }
  if (!loaded || loaded.notice !== null) {
    throw new Error('Saved sources are not confirmed complete. Review the source storage notice and retry.')
  }
  const { notice: _notice, ...saved } = loaded
  return saved
}

// Exact readback comparison allows only the native parser's documented
// default fields and removal of credential-unsafe logo addresses.
export function normalizedBackupSources(saved: SavedState): SavedState {
  if (!saved || !Array.isArray(saved.sources) || !Array.isArray(saved.guides) || !Array.isArray(saved.mappings)
      || (saved.xtreamSources !== undefined && !Array.isArray(saved.xtreamSources))) throw new Error('Invalid source configuration.')
  return {
    sources: saved.sources.map(parseSavedSource).map(source => ({ ...source, channels: source.channels.map(({ logo, ...channel }) =>
      ({ ...channel, ...(isCredentialSafeLogoUrl(logo) ? { logo } : {}) })) })),
    guides:saved.guides.map(parseSavedGuide), mappings:saved.mappings.map(parseSavedMapping),
    xtreamSources:(saved.xtreamSources ?? []).map(parseSavedXtreamSource),
  }
}

export async function readAuthoritativeBackupFolders(): Promise<NonNullable<KinoraBackupPayload['localLibraries']>> {
  try {
    const folders = await getLocalLibraries({ requireReceipt: true, requireDurableReceipt: true })
    if (new Set(folders.map(lib => lib.id)).size !== folders.length ||
        folders.some(lib => !lib.id.trim() || !lib.name.trim() || !lib.folders.length || lib.folders.some(folder => !folder.trim()) ||
          !(lib.lastScannedAt === null || Number.isFinite(lib.lastScannedAt)) ||
          typeof lib.autoScan !== 'boolean' || !Number.isFinite(lib.scanIntervalHours))) {
      throw new Error('Unconfirmed folder definitions.')
    }
    return folders.map(lib => ({
      id: lib.id, name: lib.name, folders: lib.folders, mediaType: lib.mediaType,
      lastScannedAt: lib.lastScannedAt, autoScan: lib.autoScan, scanIntervalHours: lib.scanIntervalHours,
    }))
  } catch {
    throw new Error('Local media folders could not be read safely. No vault file was created. Check storage and retry.')
  }
}

export async function readBackupNativeConfiguration(): Promise<Pick<KinoraBackupPayload, 'nativeSourcesState' | 'savedSources' | 'guideMappings' | 'localLibraries' | 'dvrRules' | 'dvrConfig'>> {
  // Browser preview does not have authoritative host source/folder/DVR stores.
  if (!inNativeShell()) return {}
  const nativeSourcesState = await readAuthoritativeBackupSources()
  const localLibraries = await readAuthoritativeBackupFolders()
  let dvr: Awaited<ReturnType<typeof dvrGetBackupConfiguration>>
  try {
    dvr = await dvrGetBackupConfiguration()
  } catch {
    throw new Error('DVR configuration could not be read safely. No vault file was created. Check storage and retry.')
  }
  return {
    nativeSourcesState, localLibraries, dvrRules: dvr.rules, dvrConfig: dvr.config,
    guideMappings: nativeSourcesState.mappings,
    savedSources: nativeSourcesState.sources.map(p => ({ id:p.id, name:p.name, label:p.label, origin:p.origin, channelCount:p.channels.length, addedAt:p.addedAt })),
  }
}
