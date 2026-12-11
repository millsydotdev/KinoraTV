// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { deflateRawSync } from 'node:zlib'
import { MAX_BOOK_FILE_BYTES } from './bookLimits'
import {
  cachedFileMatchesEdition,
  extractParagraphsFromHtml,
  extractZipEntries,
  loadAllBookProgress,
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
function buildZip(files: { name: string; content: string | Uint8Array; compression?: 0 | 8; declaredUncompressedSize?: number }[]): ArrayBuffer {
  const enc = new TextEncoder()
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const file of files) {
    const nameBytes = enc.encode(file.name)
    const plainBytes = typeof file.content === 'string' ? enc.encode(file.content) : file.content
    const compressionMethod = file.compression ?? 0
    const dataBytes = compressionMethod === 8 ? new Uint8Array(deflateRawSync(plainBytes)) : plainBytes

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(8, compressionMethod, true)
    lv.setUint32(18, dataBytes.length, true)
    lv.setUint32(22, plainBytes.length, true)
    lv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(dataBytes, 30 + nameBytes.length)
    localParts.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(10, compressionMethod, true)
    cv.setUint32(20, dataBytes.length, true)
    cv.setUint32(24, file.declaredUncompressedSize ?? plainBytes.length, true)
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
        content: `<?xml version="1.0"?><package><metadata><dc:title>Northern Meridian</dc:title><dc:creator>Clara Finch</dc:creator></metadata><manifest><item id="c1" href="ch1.xhtml"/><item id="c2" href="ch2.xhtml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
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
      { name: 'OPS/book.opf', content: `<package><metadata><dc:title>Illustrated</dc:title></metadata><manifest><item id="chapter" href="Text/chapter.xhtml"/></manifest><spine><itemref idref="chapter"/></spine></package>` },
      { name: 'OPS/Text/chapter.xhtml', content: `<html><body><h1>Morning</h1><p>First light.</p><img src="../Images/diagram.png" alt="A route across the bay"/><img src="../Images/diagram.png" alt=""/><img src="https://example.test/remote.png" alt="Remote"/><img src="../Images/active.svg" alt="SVG"/></body></html>` },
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
    saveBookProgress(
      {
        bookKey: 'epub:northern-meridian',
        title: 'Northern Meridian',
        chapterIndex: 1,
        totalChapters: 2,
        percent: 100,
        bookmarks: [{ id: 'bm-1', chapterIndex: 1, label: 'Section 2', createdAt: '2026-11-26T00:00:00Z' }],
        updatedAt: '2026-11-26T00:00:00Z',
      },
      'profile-a',
    )

    expect(loadAllBookProgress('profile-a')['epub:northern-meridian']?.percent).toBe(100)
    expect(loadAllBookProgress('profile-b')['epub:northern-meridian']).toBeUndefined()
  })

  it('keeps valid progress while skipping malformed saved rows and bookmarks', () => {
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

    expect(loadAllBookProgress('profile-a')).toEqual({
      'epub:valid': {
        bookKey: 'epub:valid', title: 'Valid', chapterIndex: 1, totalChapters: 2,
        paragraphIndex: 2, percent: 100, updatedAt: '2026-12-08T00:00:00.000Z',
        bookmarks: [
          { id: 'bm-1', chapterIndex: 1, paragraphIndex: 2, label: 'Section 2', createdAt: '2026-12-08T00:00:00.000Z' },
          { id: 'bm-legacy', chapterIndex: 0, label: 'Old section', createdAt: '2026-12-08T00:00:00.000Z' },
        ],
      },
    })
  })

  it('validates real PDF headers and stores raw PDF bytes for canvas rendering', async () => {
    const validPdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n')
    const validFile = {
      name: 'Kinora_Guide.pdf',
      arrayBuffer: async () => validPdfBytes.buffer.slice(0),
    } as unknown as File

    const parsed = await parseLocalBookFile(validFile)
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
