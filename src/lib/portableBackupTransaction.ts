type PortableBackupWriteResult = 'saved' | 'rolled-back' | 'rollback-incomplete'

export function writePortableBackupSections(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  changes: readonly (readonly [string, unknown])[],
  guards?: { expected?: ReadonlyMap<string,string|null>; ownerCurrent?: () => boolean },
): PortableBackupWriteResult {
  const attempted: { key: string; value: string; previous: string | null }[] = []
  try {
    const ownerCurrent = () => !guards?.ownerCurrent || guards.ownerCurrent()
    if (!ownerCurrent()) throw new Error('Backup owner changed')
    const entries = changes.map(([key, input]) => {
      const value = JSON.stringify(input)
      if (typeof value !== 'string') throw new Error('Invalid backup section')
      if (!ownerCurrent()) throw new Error('Backup owner changed')
      const previous = storage.getItem(key)
      if (guards?.expected?.has(key) && previous !== guards.expected.get(key)) throw new Error('Admitted backup section changed')
      return { key, value, previous }
    })
    if (new Set(entries.map(entry => entry.key)).size !== entries.length) throw new Error('Duplicate backup section')
    for (const entry of entries) {
      const { key, value, previous } = entry
      if (!ownerCurrent() || storage.getItem(key) !== previous || !ownerCurrent()) throw new Error('Backup section changed before write')
      if (previous === value) continue
      // A storage adapter can throw after mutation. Track the attempted write,
      // and restore it only if the observed bytes are still ours.
      attempted.push(entry)
      storage.setItem(key, value)
      if (storage.getItem(key) !== value || !ownerCurrent()) throw new Error('Backup write was not confirmed')
    }
    for (const { key, value } of entries) {
      if (!ownerCurrent() || storage.getItem(key) !== value || !ownerCurrent()) throw new Error('Backup section changed before completion')
    }
    return 'saved'
  } catch {
    let complete = true
    for (const { key, value, previous } of attempted.reverse()) {
      try {
        const current = storage.getItem(key)
        if (current === previous) continue
        if (current !== value || (guards?.ownerCurrent && !guards.ownerCurrent())) {
          // Do not overwrite a newer or otherwise unverified owner.
          complete = false
          continue
        }
        if (previous === null) storage.removeItem(key)
        else storage.setItem(key, previous)
        if (storage.getItem(key) !== previous) complete = false
      } catch {
        complete = false
      }
    }
    return complete ? 'rolled-back' : 'rollback-incomplete'
  }
}
