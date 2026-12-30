const statusLine = (lines, field) => {
  const candidates = lines.filter(line => line.includes(`${field}_exit_status`))
  if (candidates.length !== 1) throw new Error(`Expected exactly one ${field} exit status`)
  const match = /^\s*([a-z-]+)_exit_status=(-?\d+)\s*$/.exec(candidates[0])
  if (!match || match[1] !== field) throw new Error(`Malformed ${field} exit status line`)
  return Number(match[2])
}

export function validateOverlayModeLog(text, { mode, receiptName, head, manifestDigest, receiptSha256 }) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(mode) || typeof receiptName !== 'string' || !receiptName.endsWith('.json') ||
      !/^[a-f0-9]{40}$/.test(head ?? '') || !/^[a-f0-9]{64}$/.test(manifestDigest ?? '') || !/^[a-f0-9]{64}$/.test(receiptSha256 ?? ''))
    throw new Error('Expected a canonical overlay mode, receipt filename, source head, and exact receipt/manifest digests')
  const lines = String(text).split(/\r?\n/)
  const operatorExitStatus = statusLine(lines, 'operator')
  const receiptExitStatus = statusLine(lines, 'receipt')

  const footers = lines.filter(line => /^\s*mode=/.test(line))
  if (footers.length !== 1) throw new Error('Expected exactly one mode footer')
  const footer = /^\s*mode=([a-z0-9]+(?:-[a-z0-9]+)*)\s+cap_seconds=\d+\s+kill_after_seconds=\d+\s+exit_status=(-?\d+)\s+result=([a-z-]+)\s*$/.exec(footers[0])
  if (!footer || footer[1] !== mode) throw new Error(`Mode footer does not identify ${mode}`)
  const footerExitStatus = Number(footer[2])

  const completedReceipts = []
  for (const line of lines) {
    if (!line.trimStart().startsWith('{')) continue
    let value
    try { value = JSON.parse(line) } catch { continue }
    if (Object.hasOwn(value, 'requiredReceiptComplete')) completedReceipts.push(value)
  }
  if (completedReceipts.length !== 1) throw new Error('Expected exactly one receipt-validator summary')
  const receipt = completedReceipts[0]
  if (receipt.mode !== mode || receipt.receipt !== receiptName || receipt.requiredReceiptComplete !== true ||
      receipt.revision !== head || receipt.distManifestSha256 !== manifestDigest ||
      receipt.receiptSha256 !== receiptSha256)
    throw new Error(`Receipt-validator summary does not match ${mode}/${receiptName}`)
  if (operatorExitStatus !== 0 || receiptExitStatus !== 0 || footerExitStatus !== 0 || footer[3] !== 'success')
    throw new Error(`${mode} operator/receipt failed (${operatorExitStatus}/${receiptExitStatus}/${footerExitStatus}, ${footer[3]})`)

  return { mode, operatorExitStatus, receiptExitStatus, footerExitStatus, result: footer[3], receiptSha256: receipt.receiptSha256 }
}
