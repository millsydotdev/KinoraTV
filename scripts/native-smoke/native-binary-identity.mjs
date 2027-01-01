import { createReadStream, realpathSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'

export async function identifyNativeBinary(file) {
  const canonicalPath = realpathSync(file)
  const stat = statSync(canonicalPath)
  if (!stat.isFile()) throw new Error(`native binary is not a regular file: ${canonicalPath}`)
  const hash = createHash('sha256')
  await new Promise((resolve, reject) => {
    const input = createReadStream(canonicalPath)
    input.on('data', (chunk) => hash.update(chunk))
    input.on('error', reject)
    input.on('end', resolve)
  })
  return { path: canonicalPath, sizeBytes: stat.size, sha256: hash.digest('hex') }
}
