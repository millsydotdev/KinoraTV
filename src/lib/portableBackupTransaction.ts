type PortableBackupWriteResult = 'saved' | 'rolled-back' | 'rollback-incomplete'

export function writePortableBackupSections(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  changes: readonly (readonly [string, unknown])[],
): PortableBackupWriteResult {
  const saved: { key: string; previous: string | null }[] = []
  try {
    const entries = changes.map(([key, value]) => ({
      key,
      value: JSON.stringify(value),
      previous: storage.getItem(key),
    }))
    for (const { key, value, previous } of entries) {
      storage.setItem(key, value)
      saved.push({ key, previous })
    }
    return 'saved'
  } catch {
    let complete = true
    for (const { key, previous } of saved.reverse()) {
      try {
        if (previous === null) storage.removeItem(key)
        else storage.setItem(key, previous)
      } catch {
        complete = false
      }
    }
    return complete ? 'rolled-back' : 'rollback-incomplete'
  }
}
