// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deflateRawSync } from 'node:zlib'
import { MAX_BOOK_FILE_BYTES } from './bookLimits'
import { validateLocalPdfDocument } from './localPdfDocument'
import { authoredPdf } from './testFixtures/localPdfFixture'
vi.mock('./localPdfDocument', () => ({ validateLocalPdfDocument: vi.fn(async () => undefined) }))
import {
  cachedFileMatchesEdition,
  extractParagraphsFromHtml,
  extractZipEntries,
  readBookProgress,
  planBookProgressRestore,
  type BookReadingProgress,
  parseEpubBuffer,
  parseLocalBookFile,
  parsePlainTextToChapters,
  saveBookProgress,
} from './bookParser'

describe('local edition identity', () => {
  it('distinguishes two same-named documents and recognizes the same bytes under another filename', async () => {
    const a = new File(['First edition paragraphs'], 'Local Book.txt', { type: 'text/plain' })
    const b = new File(['Second edition paragraphs'], 'Local Book.txt', { type: 'text/plain' })
    const copy = new File(['First edition paragraphs'], 'Renamed copy.txt', { type: 'text/plain' })
    const first = await parseLocalBookFile(a)
    const second = await parseLocalBookFile(b)
    expect(first.id).toMatch(/^txt:v2:[0-9a-f]{64}$/)
    expect(first.legacyLocalId).toBe('txt:local-book')
    expect(second.legacyLocalId).toBe(first.legacyLocalId)
    expect(second.id).not.toBe(first.id)
    expect((await parseLocalBookFile(copy)).id).toBe(first.id)
    expect(await cachedFileMatchesEdition(copy, first)).toBe(true)
    expect(await cachedFileMatchesEdition(b, first)).toBe(false)
    const markdown = new File(['First edition paragraphs'], 'Local Book.md', { type: 'text/markdown' })
    expect(await cachedFileMatchesEdition(markdown, first)).toBe(false)
    expect((await parseLocalBookFile(markdown)).id).not.toBe(first.id)
    const normalizedSameText = new File(['First edition paragraphs\n'], 'Local Book.txt')
    expect((await parseLocalBookFile(normalizedSameText)).id).not.toBe(first.id)
  })
})

/** Builds a minimal ZIP fixture with stored or DEFLATE entries. */
function buildZip(files: { name: string; content: string | Uint8Array; compression?: 0 | 8; declaredUncompressedSize?: number; descriptor?: boolean; unsignedDescriptor?: boolean }[]): ArrayBuffer {
  const enc = new TextEncoder()
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const file of files) {
    const nameBytes = enc.encode(file.name)
    const plainBytes = typeof file.content === 'string' ? enc.encode(file.content) : file.content
    const compressionMethod = file.compression ?? 0
    const dataBytes = compressionMethod === 8 ? new Uint8Array(deflateRawSync(plainBytes)) : plainBytes

    let crc = 0xffffffff
    for (const byte of plainBytes) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
    crc = (crc ^ 0xffffffff) >>> 0
    const declaredSize = file.declaredUncompressedSize ?? plainBytes.length
    const descriptorSize = file.descriptor ? (file.unsignedDescriptor ? 12 : 16) : 0
    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length + descriptorSize)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, file.descriptor ? 8 : 0, true)
    lv.setUint16(8, compressionMethod, true)
    if (!file.descriptor) {
      lv.setUint32(14, crc, true)
      lv.setUint32(18, dataBytes.length, true)
      lv.setUint32(22, declaredSize, true)
    }
    lv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(dataBytes, 30 + nameBytes.length)
    if (file.descriptor) {
      let pos = 30 + nameBytes.length + dataBytes.length
      if (!file.unsignedDescriptor) { lv.setUint32(pos, 0x08074b50, true); pos += 4 }
      lv.setUint32(pos, crc, true); lv.setUint32(pos + 4, dataBytes.length, true); lv.setUint32(pos + 8, declaredSize, true)
    }
    localParts.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, file.descriptor ? 8 : 0, true)
    cv.setUint16(10, compressionMethod, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, dataBytes.length, true)
    cv.setUint32(24, declaredSize, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centralParts.push(central)

    offset += local.length
  }

  const cdStart = offset
  const cdSize = centralParts.reduce((sum, p) => sum + p.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, cdStart, true)

  const total = cdStart + cdSize + eocd.length
  const out = new Uint8Array(total)
  let pos = 0
  for (const p of localParts) {
    out.set(p, pos)
    pos += p.length
  }
  for (const p of centralParts) {
    out.set(p, pos)
    pos += p.length
  }
  out.set(eocd, pos)
  return out.buffer
}

describe('bookParser real EPUB, HTML, TXT parsing and reading progress', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('extracts paragraphs safely while stripping script and style blocks', () => {
    const html = `
      <html><head><title>Test Essay</title><style>body{color:red}</style></head>
      <body>
        <h1>The Night Sky</h1>
        <script>alert('xss')</script>
        <p>First paragraph about &amp; stars.</p>
        <p>Second paragraph about planets.</p>
      </body></html>
    `
    const parsed = extractParagraphsFromHtml(html)
    expect(parsed.title).toBe('The Night Sky')
    expect(parsed.paragraphs.join(' ')).not.toContain('alert')
    expect(parsed.paragraphs.join(' ')).not.toContain('color:red')
    expect(parsed.paragraphs).toContain('First paragraph about & stars.')
    expect(parsed.paragraphs).toContain('Second paragraph about planets.')
  })

  it('does not use a heading hidden inside an embedded or foreign subtree as the reader title', () => {
    const result = extractParagraphsFromHtml('<svg><title>Hidden SVG title</title></svg><form><h1>Hidden form heading</h1></form><h1>Visible heading<script>Hidden script</script></h1><p>Visible prose.</p>')
    expect(result.title).toBe('Visible heading')
    expect(result.paragraphs).not.toContain('Hidden form heading')
    expect(result.paragraphs).toContain('Visible prose.')
  })

  it('splits plain text and markdown into chapters cleanly', () => {
    const md = '# Prologue\n\nOpening line.\n\n# Chapter 1\n\nSecond section.'
    const chapters = parsePlainTextToChapters(md, 'Fallback')
    expect(chapters).toHaveLength(2)
    expect(chapters[0]?.title).toBe('Prologue')
    expect(chapters[1]?.title).toBe('Chapter 1')
  })

  it('parses a real EPUB ZIP archive via container.xml and OPF spine', async () => {
    const zip = buildZip([
      {
        name: 'META-INF/container.xml',
        content: `<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`,
      },
      {
        name: 'OEBPS/content.opf',
        content: `<?xml version="1.0"?><package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Northern Meridian</dc:title><dc:creator>Clara Finch</dc:creator></metadata><manifest><item id="c1" href="ch1.xhtml"/><item id="c2" href="ch2.xhtml"/><item id="external-font" href="https://no.invalid/font"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
      },
      {
        name: 'OEBPS/ch1.xhtml',
        content: `<html><body><h1>Departure</h1><p>The harbour fog lifted at dawn.</p></body></html>`,
      },
      {
        name: 'OEBPS/ch2.xhtml',
        content: `<html><body><h1>Open Water</h1><p>Compass steady due north.</p></body></html>`,
      },
    ])

    const book = await parseEpubBuffer(zip, 'Fallback')
    expect(book.title).toBe('Northern Meridian')
    expect(book.author).toBe('Clara Finch')
    expect(book.format).toBe('epub')
    expect(book.chapters).toHaveLength(2)
    expect(book.chapters[0]?.title).toBe('Departure')
    expect(book.chapters[1]?.content).toContain('Compass steady due north.')
  })

  it('renders only bounded embedded raster EPUB illustrations with their alt text', async () => {
    const zip = buildZip([
      { name: 'META-INF/container.xml', content: `<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>` },
      { name: 'OPS/book.opf', content: `<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Illustrated</dc:title></metadata><manifest><item id="chapter" href="Text/chapter.xhtml"/></manifest><spine><itemref idref="chapter"/></spine></package>` },
      { name: 'OPS/Text/chapter.xhtml', content: `<html><body><h1>Morning</h1><p>First light.</p><img src="../Images/diagram.png" alt="A route across the bay"/><img src="../Images/diagram.png" alt=""/><img src="https://example.test/remote.png" alt="Remote"/><img src="../Images/active.svg" alt="SVG"/><object><img src="../Images/diagram.png" alt="Hidden"/></object><form><img src="../Images/diagram.png" alt="Form"/></form></body></html>` },
      { name: 'OPS/Images/diagram.png', content: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]) },
      { name: 'OPS/Images/active.svg', content: '<svg/>' },
    ])

    const book = await parseEpubBuffer(zip, 'Fallback')
    expect(book.chapters[0]?.illustrations).toHaveLength(2)
    expect(book.chapters[0]?.illustrations?.[0]).toMatchObject({
      src: expect.stringMatching(/^data:image\/png;base64,/),
      alt: 'A route across the bay',
    })
    expect(book.chapters[0]?.illustrations?.[1]?.alt).toBe('')
  })

  it('rejects duplicate and archive-escaping entries rather than selecting ambiguous chapter bytes', async () => {
    await expect(extractZipEntries(buildZip([{ name: 'chapter.xhtml', content: 'first' }, { name: 'chapter.xhtml', content: 'second' }]))).rejects.toThrow('duplicate or unsafe entry path')
    await expect(extractZipEntries(buildZip([{ name: '../chapter.xhtml', content: 'outside' }]))).rejects.toThrow('duplicate or unsafe entry path')
  })

  it('rejects malformed central directories and mismatched local entry names', async () => {
    const truncated = buildZip([{ name: 'chapter.xhtml', content: 'first' }])
    new DataView(truncated).setUint16(truncated.byteLength - 22 + 10, 2, true)
    await expect(extractZipEntries(truncated)).rejects.toThrow('incomplete ZIP directory')
    const mismatch = buildZip([{ name: 'chapter.xhtml', content: 'first' }])
    new Uint8Array(mismatch)[30] = 90
    await expect(extractZipEntries(mismatch)).rejects.toThrow('inconsistent ZIP entry name')
  })

  it.each(['https://external.invalid/chapter.xhtml','../../escaping.xhtml','missing.xhtml'])('refuses a missing/external/escaping declared spine section even with unrelated readable files (%s)', async (href) => {
    const archive = buildZip([
      { name: 'META-INF/container.xml', content: '<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>' },
      { name: 'OEBPS/book.opf', content: `<package><manifest><item id="valid" href="one.xhtml"/><item id="bad" href="${href}"/></manifest><spine><itemref idref="valid"/><itemref idref="bad"/></spine></package>` },
      { name: 'OEBPS/one.xhtml', content: '<p>Valid chapter one.</p>' },
      { name: 'unrelated.xhtml', content: '<p>Must not replace declared order.</p>' },
    ])
    await expect(parseEpubBuffer(archive, 'Fallback')).rejects.toThrow('reading spine contains a missing, external, or unsupported section')
  })

  it('refuses an absent declared ID and accepts legitimate parent-relative internal chapter references', async () => {
    const make = (id: string) => buildZip([
      { name: 'META-INF/container.xml', content: '<container><rootfiles><rootfile full-path="OEBPS/package/book.opf"/></rootfiles></container>' },
      { name: 'OEBPS/package/book.opf', content: `<package><manifest><item id="one" href="../text/one.xhtml"/></manifest><spine><itemref idref="${id}"/></spine></package>` },
      { name: 'OEBPS/text/one.xhtml', content: '<p>Exact internal chapter.</p>' },
    ])
    await expect(parseEpubBuffer(make('absent'), 'Fallback')).rejects.toThrow('reading spine contains a missing, external, or unsupported section')
    expect((await parseEpubBuffer(make('one'), 'Fallback')).chapters[0]?.content).toEqual(['Exact internal chapter.'])
  })

  it('refuses unreadable container and package declarations rather than opening unrelated sorted HTML', async () => {
    const bytes = buildZip([
      { name: 'META-INF/container.xml', content: '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>' },
      { name: 'book.opf', content: '<package><manifest><item id="one" href="chapter.xhtml"/></manifest><spine><itemref idref="one"/></spine></package>' },
      { name: 'chapter.xhtml', content: '<p>Cannot infer this reading order.</p>' },
      { name: 'unrelated.xhtml', content: '<p>Must not open instead.</p>' },
    ])
    const view = new DataView(bytes)
    let central = view.getUint32(bytes.byteLength - 6, true)
    for (let index = 0; index < 2; index++) {
      // A classic but unsupported method, consistently declared in both headers.
      const local = view.getUint32(central + 42, true)
      view.setUint16(local + 8, 12, true)
      view.setUint16(central + 10, 12, true)
      central += 46 + view.getUint16(central + 28, true) + view.getUint16(central + 30, true) + view.getUint16(central + 32, true)
    }
    await expect(parseEpubBuffer(bytes, 'Fallback')).rejects.toThrow('EPUB package declaration uses unsupported ZIP compression.')
  })

  it('preserves an unsupported-only declared section in the correct order with explicit reader feedback', async () => {
    const bytes = buildZip([
      { name: 'META-INF/container.xml', content: '<container><rootfiles><rootfile full-path="book%20file.opf"/></rootfiles></container>' },
      { name: 'book file.opf', content: '<package><manifest><item id="cover" href="cover.xhtml"/><item id="story" href="story.xhtml"/></manifest><spine><itemref idref="cover"/><itemref idref="story"/></spine></package>' },
      { name: 'cover.xhtml', content: '<svg><title>Unsupported illustration</title></svg>' },
      { name: 'story.xhtml', content: '<p>Actual passage.</p>' },
    ])
    const book = await parseEpubBuffer(bytes, 'Fallback')
    expect(book.chapters).toHaveLength(2)
    expect(book.chapters[0]?.content).toEqual(['This section has no readable text or supported local illustrations.'])
    expect(book.chapters[1]?.content).toEqual(['Actual passage.'])
  })

  it('validates matching local and central CRC/size fields and the actual decoded payload', async () => {
    const data = [{ name: 'chapter.xhtml', content: '<p>Readable.</p>' }]
    const local = buildZip(data)
    new DataView(local).setUint32(14, 0, true)
    await expect(extractZipEntries(local)).rejects.toThrow('local ZIP checksum or sizes disagree')
    const size = buildZip(data)
    new DataView(size).setUint32(18, 1, true)
    await expect(extractZipEntries(size)).rejects.toThrow('local ZIP checksum or sizes disagree')
    const tampered = buildZip(data)
    const payload = new Uint8Array(tampered), offset = 30 + data[0]!.name.length + 4
    payload[offset] = payload[offset]! ^ 1
    await expect(extractZipEntries(tampered)).rejects.toThrow('ZIP payload checksum does not match')
  })

  it.each([false, true])('accepts classic valid data descriptors and rejects forged descriptor CRC (unsigned=%s)', async (unsignedDescriptor) => {
    const data = [{ name: 'chapter.xhtml', content: 'authored descriptor', compression: 8 as const, descriptor: true, unsignedDescriptor }]
    const good = buildZip(data)
    expect(new TextDecoder().decode((await extractZipEntries(good)).get('chapter.xhtml'))).toBe('authored descriptor')
    const bad = buildZip(data), view = new DataView(bad)
    const cd = view.getUint32(bad.byteLength - 6, true)
    view.setUint32(cd - 12, 0, true)
    await expect(extractZipEntries(bad)).rejects.toThrow('inconsistent ZIP data descriptor')
  })

  it('bounds actual EPUB text expansion even when the ZIP directory understates the size', async () => {
    const zip = buildZip([{
      name: 'chapter.xhtml',
      content: `<html><body><p>${'x'.repeat(9 * 1024 * 1024)}</p></body></html>`,
      compression: 8,
      declaredUncompressedSize: 1,
    }])

    await expect(extractZipEntries(zip)).rejects.toThrow('EPUB text content exceeds the supported size limit.')
  })

  it('skips unused artwork assets and rejects excessive ZIP entry counts', async () => {
    const artworkZip = buildZip([{
      name: 'images/cover.jpg',
      content: 'unused cover bytes',
      compression: 8,
      declaredUncompressedSize: 64 * 1024 * 1024,
    }])
    expect(await extractZipEntries(artworkZip)).toEqual(new Map())

    const oversizedDirectory = buildZip(Array.from({ length: 4097 }, (_, index) => ({
      name: `chapter-${index}.xhtml`,
      content: '',
    })))
    await expect(extractZipEntries(oversizedDirectory)).rejects.toThrow('EPUB archive contains too many entries to read safely.')
  })

  it('persists profile-scoped reading progress and bookmarks', () => {
    const expected = readBookProgress('profile-a')
    if (expected.status === 'blocked') throw new Error('test storage unavailable')
    expect(saveBookProgress(
      {
        bookKey: 'epub:northern-meridian',
        title: 'Northern Meridian',
        chapterIndex: 1,
        totalChapters: 2,
        percent: 100,
        bookmarks: [{ id: 'bm-1', chapterIndex: 1, label: 'Section 2', createdAt: '2026-11-26T00:00:00Z' }],
        updatedAt: '2026-11-26T00:00:00Z',
      },
      'profile-a', 'epub:northern-meridian', expected, () => true,
    ).status).toBe('saved')

    const a = readBookProgress('profile-a'), b = readBookProgress('profile-b')
    expect(a.status === 'ready' && a.entries['epub:northern-meridian']?.percent).toBe(100)
    expect(b.status).toBe('missing')
  })

  it('blocks mutation of a document containing malformed saved rows and bookmarks', () => {
    localStorage.setItem('kinora.reading_progress.v1.profile-a', JSON.stringify({
      'epub:valid': {
        bookKey: 'epub:valid', title: 'Valid', chapterIndex: 1, totalChapters: 2,
        paragraphIndex: 2, percent: 100, updatedAt: '2026-12-08T00:00:00.000Z',
        bookmarks: [
          { id: 'bm-1', chapterIndex: 1, paragraphIndex: 2, label: 'Section 2', createdAt: '2026-12-08T00:00:00.000Z' },
          { id: 'bm-legacy', chapterIndex: 0, label: 'Old section', createdAt: '2026-12-08T00:00:00.000Z' },
          { id: 'bm-invalid', chapterIndex: 0, paragraphIndex: 0.5, label: 'Invalid', createdAt: '2026-12-08T00:00:00.000Z' },
          null,
        ],
      },
      'epub:negative-paragraph': {
        bookKey: 'epub:negative-paragraph', title: 'Negative', chapterIndex: 0, totalChapters: 1,
        paragraphIndex: -1, percent: 0, updatedAt: '2026-12-08T00:00:00.000Z',
      },
      'epub:fractional-paragraph': {
        bookKey: 'epub:fractional-paragraph', title: 'Fractional', chapterIndex: 0, totalChapters: 1,
        paragraphIndex: 0.5, percent: 0, updatedAt: '2026-12-08T00:00:00.000Z',
      },
      'epub:broken': { bookKey: 'epub:broken', title: 'Broken' },
    }))

    const raw = localStorage.getItem('kinora.reading_progress.v1.profile-a')
    expect(readBookProgress('profile-a')).toEqual({ status: 'blocked', profileId: 'profile-a' })
    expect(localStorage.getItem('kinora.reading_progress.v1.profile-a')).toBe(raw)

  })

  it('requires decoder admission after PDF header before preserving exact bytes for canvas rendering', async () => {
    const validPdfBytes = authoredPdf()
    const validFile = {
      name: 'Kinora_Guide.pdf',
      arrayBuffer: async () => validPdfBytes.buffer.slice(0),
    } as unknown as File

    const current = () => true
    const decoder = vi.mocked(validateLocalPdfDocument)
    decoder.mockClear()
    const parsed = await parseLocalBookFile(validFile, current)
    expect(decoder).toHaveBeenCalledExactlyOnceWith(validPdfBytes, current, undefined, undefined)
    expect(parsed.format).toBe('pdf')
    expect(parsed.title).toBe('Kinora Guide')
    expect(parsed.pdfBytes).toBeInstanceOf(Uint8Array)
    expect(parsed.pdfBytes?.byteLength).toBe(validPdfBytes.byteLength)

    const bogusBytes = new TextEncoder().encode('<html>not a pdf</html>')
    const invalidFile = {
      name: 'Fake.pdf',
      arrayBuffer: async () => bogusBytes.buffer.slice(0),
    } as unknown as File

    await expect(parseLocalBookFile(invalidFile)).rejects.toThrow('missing %PDF- header')
    expect(decoder).toHaveBeenCalledTimes(1)
    decoder.mockRejectedValueOnce(new Error('Selected file could not be decoded as a readable PDF document.'))
    await expect(parseLocalBookFile(validFile)).rejects.toThrow('could not be decoded')
    expect(decoder).toHaveBeenCalledTimes(2)
    await expect(parseLocalBookFile(validFile, () => false)).rejects.toThrow('retired')
    expect(decoder).toHaveBeenCalledTimes(2)
  })

  it.each(['Large.epub', 'Large.pdf', 'Large.txt', 'Large.md', 'Large.html', 'Large.xhtml'])('rejects oversized supported files before reading bytes (%s)', async (name) => {
    const oversizedFile = {
      name,
      size: MAX_BOOK_FILE_BYTES + 1,
      arrayBuffer: () => { throw new Error('File bytes should not be read') },
      text: () => { throw new Error('File text should not be read') },
    } as unknown as File

    await expect(parseLocalBookFile(oversizedFile)).rejects.toThrow('Selected file exceeds the 25 MiB Reader limit.')
  })

  it('refuses unrecognized book extensions instead of parsing them as plain text', async () => {
    const unsupportedFile = new File(['not readable text'], 'Example.mobi', { type: 'application/x-mobipocket-ebook' })
    await expect(parseLocalBookFile(unsupportedFile)).rejects.toThrow('Kinora Reader does not support this file format.')
  })
})

describe('local comic archives', () => {
  const page = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5lUAAAAASUVORK5CYII='), (char) => char.charCodeAt(0))
  const open = (entries: Parameters<typeof buildZip>[0]) =>
    parseLocalBookFile(new File([buildZip(entries)], 'North Coast.cbz'))

  it('opens bounded PNG pages with ordinal navigation, ignoring ZIP folder metadata', async () => {
    const book = await open([
      { name: 'pages/2.png', content: page },
      { name: '__MACOSX/.thumb.gif', content: page },
      { name: 'pages/1.png', content: page, compression: 8 },
    ])
    expect(book.id).toMatch(/^cbz:v2:[0-9a-f]{64}$/)
    expect(book.chapters.map((chapter) => [chapter.title, chapter.illustrations?.[0]?.alt])).toEqual([
      ['Page 1', 'Comic page 1 of 2'], ['Page 2', 'Comic page 2 of 2'],
    ])
  })

  it('refuses incomplete, unsupported or unsafe raster collections', async () => {
    const huge = page.slice()
    new DataView(huge.buffer).setUint32(16, 40000)
    await expect(open([{ name: '01.png', content: huge }])).rejects.toThrow('oversized raster page')
    await expect(open([{ name: '01.png', content: page }, { name: '02.webp', content: page }])).rejects.toThrow('unsupported page images')
    await expect(open([{ name: 'notes.txt', content: 'No comic pages' }])).rejects.toThrow('No readable PNG or JPEG pages')
  })
})

describe('checked book progress receipts', () => {
  const profile = 'checked-reader'
  const key = 'kinora.reading_progress.v1.checked-reader'
  const book: BookReadingProgress = {
    bookKey: 'txt:edition-a', title: 'Same title', chapterIndex: 1, paragraphIndex: 2,
    totalChapters: 3, percent: 45, bookmarks: [], updatedAt: '2026-12-01T00:00:00Z',
  }
  beforeEach(() => localStorage.clear())
  const receipt = () => {
    const current = readBookProgress(profile)
    if (current.status === 'blocked') throw new Error('fixture not admitted')
    return current
  }

  it.each(['{broken', 'null', '[]', '', '{"a":{},"a":{}}', '{"txt:wrong":{"bookKey":"txt:other"}}'])('refuses corrupt bytes without writing: %s', (raw) => {
    const expected = receipt()
    localStorage.setItem(key, raw)
    expect(readBookProgress(profile).status).toBe('blocked')
    expect(saveBookProgress(book, profile, book.bookKey, expected, () => true)).toEqual({ status: 'refused', reason: 'blocked' })
    expect(localStorage.getItem(key)).toBe(raw)
  })

  it('merges distinct backup editions without changing siblings, refusing ambiguity and bad raw bytes', () => {
    const peer = { ...book, bookKey: 'txt:peer' }
    const raw = JSON.stringify({ [peer.bookKey]: peer })
    const plan = planBookProgressRestore(raw, { [book.bookKey]: book }, profile)
    expect(plan.status === 'ready' && JSON.parse(plan.raw!)).toEqual({ [peer.bookKey]: peer, [book.bookKey]: book })
    expect(planBookProgressRestore('{broken', { [book.bookKey]: book }, profile)).toEqual({ status: 'blocked' })
    expect(planBookProgressRestore(raw, { [peer.bookKey]: { ...peer, chapterIndex: 2 } }, profile)).toEqual({ status: 'conflict' })
    expect(planBookProgressRestore(raw, { [peer.bookKey]: { ...peer, privatePlaybackUrl: 'fixture-only' } }, profile)).toEqual({ status: 'blocked' })
    expect(planBookProgressRestore(raw, { [peer.bookKey]: peer }, profile)).toEqual({ status: 'ready', raw })
    const reordered = Object.fromEntries(Object.entries(peer).reverse())
    expect(planBookProgressRestore(raw, { [peer.bookKey]: reordered }, profile)).toEqual({ status: 'ready', raw })
  })

  it('refuses stale sibling revisions and foreign profile or edition receipts', () => {
    const initial = receipt()
    const peer = { ...book, bookKey: 'txt:edition-b', chapterIndex: 0 }
    const saved = saveBookProgress(peer, profile, peer.bookKey, initial, () => true)
    expect(saved.status).toBe('saved')
    const raw = localStorage.getItem(key)
    expect(saveBookProgress(book, profile, book.bookKey, initial, () => true)).toEqual({ status: 'refused', reason: 'changed' })
    expect(saveBookProgress(book, 'foreign', book.bookKey, receipt(), () => true)).toEqual({ status: 'refused', reason: 'owner' })
    expect(saveBookProgress(book, profile, peer.bookKey, receipt(), () => true)).toEqual({ status: 'refused', reason: 'owner' })
    expect(saveBookProgress(book, profile, book.bookKey, receipt(), () => false)).toEqual({ status: 'refused', reason: 'owner' })
    expect(localStorage.getItem(key)).toBe(raw)
    expect(readBookProgress('foreign').status).toBe('missing')
  })

  it('refuses authority retired during the final storage comparison before any setItem', () => {
    const expected = receipt()
    const original = localStorage.getItem.bind(localStorage)
    let current = true
    let reads = 0
    const get = vi.spyOn(localStorage, 'getItem').mockImplementation((name) => {
      const value = original(name)
      if (name === key && ++reads === 2) current = false
      return value
    })
    const write = vi.spyOn(localStorage, 'setItem')
    try {
      expect(saveBookProgress(book, profile, book.bookKey, expected, () => current)).toEqual({ status: 'refused', reason: 'owner' })
      expect(write).not.toHaveBeenCalled()
    } finally { get.mockRestore(); write.mockRestore() }
    expect(localStorage.getItem(key)).toBeNull()
  })

  it.each(['throws', 'silently refuses'])('retains the exact sibling and old checkpoint if storage %s', (failure) => {
    const initial = receipt()
    expect(saveBookProgress(book, profile, book.bookKey, initial, () => true).status).toBe('saved')
    const before = receipt()
    const raw = before.raw
    const original = localStorage.setItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (name !== key) original(name, value)
      else if (failure === 'throws') throw new DOMException('quota', 'QuotaExceededError')
    })
    try {
      expect(saveBookProgress({ ...book, chapterIndex: 2 }, profile, book.bookKey, before, () => true))
        .toEqual({ status: 'refused', reason: 'unconfirmed' })
      expect(localStorage.getItem(key)).toBe(raw)
    } finally { spy.mockRestore() }
    const retried = saveBookProgress({ ...book, chapterIndex: 2 }, profile, book.bookKey, before, () => true)
    expect(retried.status === 'saved' && retried.receipt.entries[book.bookKey]?.chapterIndex).toBe(2)
  })
})
