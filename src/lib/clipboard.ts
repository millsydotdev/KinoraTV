export async function writeClipboardText(text: string): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') return false
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export async function readClipboardText(): Promise<string | null> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.readText !== 'function') return null
    return await navigator.clipboard.readText()
  } catch {
    return null
  }
}
