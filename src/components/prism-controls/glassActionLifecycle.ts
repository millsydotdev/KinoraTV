export type GlassActionLifecycleState = 'idle' | 'pending' | 'success'

/** Run one action and report its completion without letting stale or unmounted results repaint. */
export async function runGlassAction(
  action: () => unknown,
  setState: (state: GlassActionLifecycleState) => void,
  isCurrent: () => boolean = () => true,
  onError?: (error: unknown) => void,
  onSuccess?: () => void,
): Promise<void> {
  setState('pending')
  try {
    await action()
    if (isCurrent()) {
      setState('success')
      onSuccess?.()
    }
  } catch (error) {
    if (isCurrent()) {
      setState('idle')
      onError?.(error)
    }
  }
}
