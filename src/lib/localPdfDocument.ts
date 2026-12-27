import type { PDFDocumentLoadingTask } from 'pdfjs-dist'

/** Only user-provided bytes; no URL, remote font/CMap/wasm location or PDF
 * scripting/annotation action authority. Keep the renderer and admission on
 * the same local PDF.js options. PDF.js owns its local bundled worker. */
export function localPdfDocumentOptions(bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return {
    data: copy,
    useSystemFonts: true,
    useWorkerFetch: false,
    enableXfa: false,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
  }
}

export async function startLocalPdfDocument(
  bytes: Uint8Array, isCurrent: () => boolean = () => true,
): Promise<PDFDocumentLoadingTask | null> {
  const [pdfjs, workerUrlMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  if (!isCurrent()) return null
  if (pdfjs.GlobalWorkerOptions && workerUrlMod.default) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default
  }
  const task = pdfjs.getDocument(localPdfDocumentOptions(bytes))
  // A caller may retire between task creation and the async return. Observe
  // rejection immediately without converting the original task promise into
  // success; each exact owner still awaits its own result or destroys it.
  void task.promise.catch(() => {})
  return task
}

/** Admit the actual document and its first page structure before a shelf
 * success/cache or reader "Opened" receipt. This is not a raster receipt;
 * actual page paint and text still belong to the owned canvas renderer. */
export async function validateLocalPdfDocument(
  bytes: Uint8Array, isCurrent: () => boolean = () => true,
  start: typeof startLocalPdfDocument = startLocalPdfDocument,
  signal?: AbortSignal,
): Promise<void> {
  const failure = 'Selected file could not be decoded as a readable PDF document.'
  const current = () => !signal?.aborted && isCurrent()
  let task: PDFDocumentLoadingTask | null = null
  let destruction: Promise<void> | null = null
  const destroy = () => {
    if (task && !destruction) {
      void task.promise.catch(() => {})
      try { destruction = task.destroy() } catch { destruction = Promise.reject(new Error(failure)) }
      void destruction.catch(() => {})
    }
    return destruction
  }
  let abortReject: (error: Error) => void = () => {}
  const abortFailure = new Promise<never>((_resolve, reject) => { abortReject = reject })
  void abortFailure.catch(() => {})
  const abort = () => { destroy(); abortReject(new Error(failure)) }
  try {
    if (!current()) throw new Error(failure)
    task = await start(bytes, current)
    if (!task || !current()) throw new Error(failure)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    const doc = await Promise.race([task.promise, abortFailure])
    if (!current() || !Number.isSafeInteger(doc.numPages) || doc.numPages < 1) throw new Error(failure)
    await Promise.race([doc.getPage(1), abortFailure])
    if (!current()) throw new Error(failure)
  } catch {
    // Do not publish PDF-controlled decoder strings or underlying worker details.
    throw new Error(failure)
  } finally {
    signal?.removeEventListener('abort', abort)
    try { await destroy() } catch { throw new Error(failure) }
  }
  if (!current()) throw new Error(failure)
}
