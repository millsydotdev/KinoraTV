/** Own only the opt-in Lab simulation timer. Retired promises settle after
 * the consuming component commits its reset/unmount, never publish elapsed. */
type Clock<Handle> = {
  now: () => number
  schedule: (callback: () => void, duration: number) => Handle
  cancel: (handle: Handle) => void
}
export function createLabComparisonTimer<Handle>(
  clock: Clock<Handle>, duration: number, onElapsed: (elapsed: number) => void,
) {
  type Owner = { handle?: Handle; finish: () => void }
  let current: Owner | null = null
  const retired: Array<() => void> = []
  const retire = () => {
    const previous = current
    current = null
    if (!previous) return
    if (previous.handle !== undefined) clock.cancel(previous.handle)
    retired.push(previous.finish)
  }
  const settleRetired = () => {
    for (const finish of retired.splice(0)) finish()
  }
  const start = () => new Promise<void>(resolve => {
    retire()
    const started = clock.now()
    const owner: Owner = { finish: resolve }
    current = owner
    owner.handle = clock.schedule(() => {
      if (current !== owner) return
      current = null
      onElapsed(clock.now() - started)
      owner.finish()
    }, duration)
  })
  return { start, retire, settleRetired }
}
