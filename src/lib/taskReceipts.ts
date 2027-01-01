/** A deliberately small local history of generic operation outcomes, not media data or native job authority. */
export const TASK_RECEIPT_LABELS = {
  'local-scan': 'Local folder scan',
  'playlist-refresh': 'Refresh playlist',
  'provider-refresh': 'Refresh provider catalogue',
  'guide-refresh': 'Update programme guide',
  'guide-reimport': 'Reimport programme guide',
  'download-start': 'Start download',
  'download-pause': 'Pause download',
  'download-resume': 'Resume download',
  'download-retry': 'Retry download',
  'download-cancel': 'Cancel download',
  'download-delete': 'Delete download',
  'recording-start': 'Start recording',
  'recording-schedule': 'Schedule recording',
  'recording-stop': 'Stop recording',
  'recording-cancel': 'Cancel scheduled recording',
  'recording-delete': 'Delete recording',
  'recording-protect': 'Protect recording',
  'recording-unprotect': 'Remove recording protection',
  'recording-rule-save': 'Save series rule',
  'recording-rule-delete': 'Remove series rule',
} as const
export type TaskReceiptKind = keyof typeof TASK_RECEIPT_LABELS
export type TaskReceiptStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'unconfirmed'
export type TaskReceipt = {
  id: string
  profileId: string
  profileCreatedAt: number
  kind: TaskReceiptKind
  status: TaskReceiptStatus
  startedAt: number
  completedAt?: number
  warningCount?: number
}
const PREFIX = 'kinora.task_receipt.v1.'
const LIMIT = 40
const idValid = (id: unknown): id is string => typeof id === 'string' && !/[^a-z0-9-]/.test(id) && /^task-[0-9]+-[a-z0-9-]{4,64}$/.test(id)
const profileValid = (id: unknown): id is string => typeof id === 'string' && id.length >= 1 && id.length <= 80 && !/[^A-Za-z0-9_-]/.test(id)
const timeValid = (time: unknown): time is number => typeof time === 'number' && Number.isSafeInteger(time) && time >= 0
const statuses = new Set<TaskReceiptStatus>(['running', 'completed', 'failed', 'cancelled', 'unconfirmed'])
export function taskReceiptKey(receipt: Pick<TaskReceipt, 'id' | 'profileId'>): string {
  return PREFIX + receipt.id + '.' + receipt.profileId
}
/** Match only the requested profile's storage namespace, not private payloads. */
export function isTaskReceiptStorageKey(key: string | null, profileId: string): boolean {
  return typeof key === 'string' && profileValid(profileId) && key.startsWith(PREFIX) && key.endsWith('.' + profileId)
}
export function parseTaskReceipt(raw: string, profileId: string, profileCreatedAt: number): TaskReceipt | null {
  if (!profileValid(profileId) || raw.length > 800) return null
  try {
    const r = JSON.parse(raw) as Record<string, unknown> | null
    if (!r || !idValid(r.id) || r.profileId !== profileId || r.profileCreatedAt !== profileCreatedAt ||
        !timeValid(r.profileCreatedAt) || !timeValid(r.startedAt) ||
        typeof r.kind !== 'string' || !Object.hasOwn(TASK_RECEIPT_LABELS, r.kind) ||
        typeof r.status !== 'string' || !statuses.has(r.status as TaskReceiptStatus) ||
        (r.status === 'running' ? r.completedAt !== undefined : !timeValid(r.completedAt) || r.completedAt < r.startedAt) ||
        (r.warningCount !== undefined && (r.status !== 'completed' || !timeValid(r.warningCount)))) return null
    // Explicit projection avoids accepting names, media URLs, filesystem paths, errors, credentials or action inputs.
    return { id: r.id, profileId, profileCreatedAt, kind: r.kind as TaskReceiptKind, status: r.status as TaskReceiptStatus,
      startedAt: r.startedAt, ...(timeValid(r.completedAt) ? { completedAt: r.completedAt } : {}),
      ...(timeValid(r.warningCount) ? { warningCount: r.warningCount } : {}) }
  } catch { return null }
}
type ReceiptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'>
export type LoadedTaskReceipts = { rows: { receipt: TaskReceipt; raw: string }[]; unavailable: boolean }
export function readTaskReceipts(storage: ReceiptStorage, profileId: string, createdAt: number): LoadedTaskReceipts {
  if (!profileValid(profileId) || !timeValid(createdAt)) return { rows: [], unavailable: true }
  try {
    const rows: LoadedTaskReceipts['rows'] = []
    const keys = new Set<string>()
    const observed = new Map<string, string>()
    const length = storage.length
    for (let i = 0; i < length; i++) {
      const key = storage.key(i)
      if (!key || keys.has(key)) return { rows: [], unavailable: true }
      keys.add(key)
      if (!isTaskReceiptStorageKey(key, profileId)) continue
      const raw = storage.getItem(key)
      if (raw === null || raw.length > 800) return { rows: [], unavailable: true }
      // Validate the complete stored receipt under its own recorded incarnation.
      // An older valid profile with the same ID is not this owner's history;
      // leave it untouched and never expose it or count it against this owner.
      const parsed = JSON.parse(raw) as Record<string, unknown> | null
      if (!parsed || !timeValid(parsed.profileCreatedAt)) return { rows: [], unavailable: true }
      const receipt = parseTaskReceipt(raw, profileId, parsed.profileCreatedAt)
      if (!receipt || taskReceiptKey(receipt) !== key) return { rows: [], unavailable: true }
      observed.set(key, raw)
      if (receipt.profileCreatedAt !== createdAt) continue
      rows.push({ receipt, raw })
      if (rows.length > LIMIT) return { rows: [], unavailable: true }
    }
    // A same-length replacement is still a changed observed receipt. This
    // readback detects observed interference, not a cross-window transaction.
    if (storage.length !== length || [...observed].some(([key, raw]) => storage.getItem(key) !== raw)) return { rows: [], unavailable: true }
    for (let i = 0; i < length; i++) if (!keys.delete(storage.key(i) ?? '')) return { rows: [], unavailable: true }
    if (keys.size > 0 || storage.length !== length || [...observed].some(([key, raw]) => storage.getItem(key) !== raw) || storage.length !== length) return { rows: [], unavailable: true }
    return { rows: rows.sort((a, b) => b.receipt.startedAt - a.receipt.startedAt || a.receipt.id.localeCompare(b.receipt.id)), unavailable: false }
  } catch { return { rows: [], unavailable: true } }
}
/** Compare one exact row; do not overwrite another window's receipt, or silently clear history. */
export function writeTaskReceipt(storage: ReceiptStorage, receipt: TaskReceipt, expectedRaw: string | null, ownerCurrent:()=>boolean=()=>true): string | null {
  const raw = JSON.stringify(receipt)
  const verified = parseTaskReceipt(raw, receipt.profileId, receipt.profileCreatedAt)
  if (!verified || JSON.stringify(verified) !== raw) return null
  const key = taskReceiptKey(verified)
  try {
    if (!ownerCurrent() || storage.getItem(key) !== expectedRaw || !ownerCurrent()) return null
    if (expectedRaw === null) {
      const current = readTaskReceipts(storage, receipt.profileId, receipt.profileCreatedAt)
      if (current.unavailable || current.rows.length >= LIMIT) return null
    }
    // Enumeration above may have yielded to an external storage change. Recheck
    // the exact row immediately before writing (still not a cross-window CAS).
    if (!ownerCurrent() || storage.getItem(key) !== expectedRaw || !ownerCurrent()) return null
    storage.setItem(key, raw)
    return storage.getItem(key) === raw && ownerCurrent() ? raw : null
  } catch { return null }
}
export function removeTaskReceipt(storage: ReceiptStorage, receipt: TaskReceipt, expectedRaw: string, ownerCurrent:()=>boolean=()=>true): boolean {
  const key = taskReceiptKey(receipt)
  try {
    if (!ownerCurrent() || storage.getItem(key) !== expectedRaw || !ownerCurrent()) return false
    storage.removeItem(key)
    return storage.getItem(key) === null && ownerCurrent()
  } catch { return false }
}
export function receiptRecovery(kind: TaskReceiptKind): string {
  if (kind === 'local-scan') return 'Check the folder in Sources › Local folders. Use Scan Now if another scan is needed.'
  if (kind === 'playlist-refresh') return 'Check the playlist in Sources. Use its refresh action if another refresh is needed.'
  if (kind === 'provider-refresh') return 'Check the provider and its last successful catalogue read in Sources. Refresh again only if another read is needed.'
  if (kind === 'guide-refresh' || kind === 'guide-reimport') return 'Check the guide in Sources. Use its update or file import action if needed.'
  if (kind.startsWith('download-')) return 'Check the transfer in Downloads before retrying an action. A past request receipt is not the file status.'
  if (kind.startsWith('recording-rule-')) return 'Check Series Rules in Recordings before trying the action again.'
  return 'Check the current recording or schedule in Recordings before trying the action again.'
}
