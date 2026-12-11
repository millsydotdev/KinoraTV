const MAX_COMIC_DIMENSION = 7500
const MAX_COMIC_PIXELS = 12_000_000
const JPEG_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

const rasterSizeAllowed = (width: number, height: number) =>
  width > 0 && height > 0 && width <= MAX_COMIC_DIMENSION && height <= MAX_COMIC_DIMENSION && width * height <= MAX_COMIC_PIXELS

export function isSafeComicRaster(bytes: Uint8Array, name: string): boolean {
  if (bytes.length < 24) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (/\.png$/i.test(name)) {
    return view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
      view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452 &&
      rasterSizeAllowed(view.getUint32(16), view.getUint32(20))
  }
  if (!/\.jpe?g$/i.test(name) || view.getUint16(0) !== 0xffd8) return false
  let offset = 2
  while (offset + 3 < bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return false
    const size = view.getUint16(offset)
    if (size < 2 || offset + size > bytes.length) return false
    if (marker !== undefined && JPEG_FRAME_MARKERS.has(marker)) {
      return size >= 8 && rasterSizeAllowed(view.getUint16(offset + 5), view.getUint16(offset + 3))
    }
    offset += size
  }
  return false
}
