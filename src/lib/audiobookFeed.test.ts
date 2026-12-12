// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { audiobookChapterTrack, continueAudiobookIndex, parseAudiobookFeed } from './audiobookFeed'

const url = 'https://library.example.test/story/rss'
const xml = `<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>The Harbour</title>
  <author>Fixture Author</author><narrator>Fixture Narrator</narrator>
  <item><guid>chapter-two</guid><title>Two</title><itunes:episode>2</itunes:episode><enclosure url="/two.flac" type="audio/flac"/></item>
  <item><guid>chapter-one</guid><title>One</title><itunes:episode>1</itunes:episode><enclosure url="/one.flac" type="audio/flac"/></item>
  <item><title>Same file</title><enclosure url="/two.flac#duplicate" type="audio/flac"/></item>
  <item><title>Metadata only</title><link>/landing</link></item>
  <item><title>Unsupported</title><enclosure url="https://user:pass@library.example.test/no.mp3" type="audio/mpeg"/></item>
</channel></rss>`

describe('public single-audiobook feeds', () => {
  it('keeps only real titled audio enclosures and respects unique explicit order', async () => {
    const book = await parseAudiobookFeed(xml, url)
    expect(book).toMatchObject({ title: 'The Harbour', author: 'Fixture Author', narrator: 'Fixture Narrator' })
    expect(book.chapters.map((chapter) => [chapter.title, chapter.url])).toEqual([
      ['One', 'https://library.example.test/one.flac'], ['Two', 'https://library.example.test/two.flac'],
    ])
    expect((await parseAudiobookFeed(xml, url + '#fragment')).chapters).toEqual(book.chapters)
    expect((await parseAudiobookFeed(xml, url + '/other')).chapters.map((chapter) => chapter.id)).not.toEqual(book.chapters.map((chapter) => chapter.id))
  })

  it('retains declared cover artwork and distinct book attribution in chapter playback', async () => {
    const withArt = xml.replace('<author>', '<image><url>/cover.webp</url></image><author>')
    const book = await parseAudiobookFeed(withArt, url)
    const chapter = book.chapters[0]!
    expect(audiobookChapterTrack(book, chapter)).toMatchObject({
      id: chapter.id, name: 'One', provider: 'Fixture Author', collectionTitle: 'The Harbour',
      artworkUrl: 'https://library.example.test/cover.webp',
    })
    const denied = withArt.replace('/cover.webp', 'https://user:pass@library.example.test/cover.webp')
    expect((await parseAudiobookFeed(denied, url)).artworkUrl).toBeUndefined()
  })

  it('continues the most recently listened chapter or follows a completed chapter', async () => {
    const book = await parseAudiobookFeed(xml, url)
    expect(continueAudiobookIndex(book, () => null)).toBe(0)
    expect(continueAudiobookIndex(book, (chapter) => chapter.title === 'One' ? {
      isFinished: true, positionMs: 0, updatedAt: '2026-12-11T09:00:00Z',
    } : null)).toBe(1)
    expect(continueAudiobookIndex(book, (chapter) => chapter.title === 'Two' ? {
      isFinished: false, positionMs: 2161, updatedAt: '2026-12-11T10:00:00Z',
    } : null)).toBe(1)
  })

  it('requires media in the feed instead of presenting the catalogue website as a recording', async () => {
    await expect(parseAudiobookFeed('<rss><channel><title>Directory</title><item><title>Browse</title><link>/catalog</link></item></channel></rss>', url))
      .rejects.toThrow('No titled, playable audio')
  })
})
