import { writePortableBackupSections } from './portableBackupTransaction'
import type { StreamVariant } from '../data/types'

// Profile-scoped calibration receipts. Unqualified v1 keys are retained as-is;
// an old raw channel ID cannot prove which source, variant or household owner it meant.
export const calibrationStorageKey = (profileId: string) => `kinora.stream_offsets.v2.${profileId}`
export type Calibration = { audioDelayMs: number; subDelaySecs: number }
export type CalibrationDocument = { version: 2; offsets: Record<string, Calibration> }
type Owner = readonly ['real' | 'sample', string, string | null, string | null, string | null]
type Receipt = { raw: string | null; document: CalibrationDocument }
type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const empty = (): CalibrationDocument => ({ version: 2, offsets: {} })
export function calibrationOwnerKey(owner: Owner): string {
  return JSON.stringify(owner)
}
export function activeCalibrationKey(stream: {ref?: string; streamUrl: string; isLive?: boolean; sourceId?: string;
  channel?: {id: string; sourceId: string | null}; streamOptions?: StreamVariant[]; selectedServerId?: string} | null): string | null {
  if (!stream?.ref || !stream.streamUrl) return null
  const variants = stream.streamOptions ?? []
  if (stream.isLive && variants.length) {
    // A selected server ID alone is insufficient if duplicates occur. Match the
    // actual active URL in memory when inferring an old dock selection; never store it.
    const matches = stream.selectedServerId
      ? variants.filter(v => v.id === stream.selectedServerId)
      : variants.filter(v => v.streamUrl === stream.streamUrl)
    if (matches.length !== 1) return null
    const variant = matches[0]!
    return calibrationOwnerKey(['real', stream.ref, variant.sourceId, variant.id, variant.providerChannelId ?? null])
  }
  const sourceId = stream.sourceId ?? stream.channel?.sourceId ?? null
  if (stream.isLive && (!stream.channel || !sourceId)) return null
  return calibrationOwnerKey(['real', stream.ref, sourceId, stream.isLive ? stream.channel?.id ?? null : null, null])
}
function isOwnerKey(key: string): boolean {
  try {
    const parsed: unknown = JSON.parse(key)
    return Array.isArray(parsed) && parsed.length === 5 &&
      (parsed[0] === 'real' || parsed[0] === 'sample') &&
      typeof parsed[1] === 'string' && parsed[1].length > 0 &&
      parsed.slice(2).every(x => x === null || (typeof x === 'string' && x.length > 0)) &&
      parsed.every(x => typeof x !== 'string' || !/[:][/][/]|[\u0000-\u001f]/.test(x)) &&
      JSON.stringify(parsed) === key
  } catch { return false }
}
export function isCalibration(value: unknown): value is Calibration {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return Object.keys(row).length === 2 &&
    typeof row.audioDelayMs === 'number' && Number.isFinite(row.audioDelayMs) && row.audioDelayMs >= 0 && row.audioDelayMs <= 1000 &&
    typeof row.subDelaySecs === 'number' && Number.isFinite(row.subDelaySecs) && Math.abs(row.subDelaySecs) <= 10
}
export function parseCalibrationDocument(value: unknown): CalibrationDocument | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const doc = value as Record<string, unknown>
  if (Object.keys(doc).length !== 2 || doc.version !== 2 || !doc.offsets || typeof doc.offsets !== 'object' || Array.isArray(doc.offsets)) return null
  const rows = Object.entries(doc.offsets)
  if (!rows.every(([key, entry]) => isOwnerKey(key) && isCalibration(entry))) return null
  return {version: 2, offsets: Object.fromEntries(rows) as Record<string, Calibration>}
}
export function readCalibration(storage: StorageAccess, profileId: string): Receipt | null {
  try {
    const raw = storage.getItem(calibrationStorageKey(profileId))
    const document = raw === null ? empty() : parseCalibrationDocument(JSON.parse(raw))
    return document ? {raw, document} : null
  } catch { return null }
}
export function writeCalibration(storage: StorageAccess, profileId: string, ownerKey: string, value: Calibration | null, ownerCurrent: () => boolean): boolean {
  if (!isOwnerKey(ownerKey) || (value !== null && !isCalibration(value)) || !ownerCurrent()) return false
  const receipt = readCalibration(storage, profileId)
  if (!receipt) return false
  const key = calibrationStorageKey(profileId)
  const offsets = {...receipt.document.offsets}
  if (value === null) delete offsets[ownerKey]
  else offsets[ownerKey] = value
  const next = JSON.stringify({version: 2, offsets})
  try {
    if (!ownerCurrent() || storage.getItem(key) !== receipt.raw) return false
    if (receipt.raw === next || (receipt.raw === null && value === null)) return true
    let first = true
    const guarded: StorageAccess = {
      getItem: target => {
        const actual = storage.getItem(target)
        if (first) {
          first = false
          if (!ownerCurrent() || actual !== receipt.raw) throw Error('Calibration owner changed before write')
        }
        return actual
      },
      setItem: (target, bytes) => {
        // Admission applies to the forward write, not to rollback of this exact
        // attempted value (the transactional helper fences rollback by bytes).
        if (bytes === next && !ownerCurrent()) throw Error('Calibration owner changed')
        storage.setItem(target, bytes)
      },
      removeItem: target => storage.removeItem(target),
    }
    if (writePortableBackupSections(guarded, [[key, {version: 2, offsets}]]) !== 'saved') return false
    return ownerCurrent() && storage.getItem(key) === next
  } catch { return false }
}

// Same-tab successful backup restores do not emit the browser storage event.
// Call only once the owned durable transaction has actually been confirmed.
export const CALIBRATION_RESTORED_EVENT = 'kinora:player-calibration-restored'
export function notifyCalibrationRestored(profileId: string): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CALIBRATION_RESTORED_EVENT, {detail: {profileId}}))
}
