// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { audiobookChapterTrack, continueAudiobookIndex, loadFeedAudiobooks, parseAudiobookFeed, readFeedAudiobookReceipt, replaceFeedAudiobooks, checkedFeedRefresh } from './audiobookFeed'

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

  it('canonicalizes valid historical saved artwork in memory without rewriting the shelf', async () => {
    const book = await parseAudiobookFeed(xml, url)
    const original = { ...book, artworkUrl: '  HTTPS://LIBRARY.EXAMPLE.TEST/cover.webp#legacy  ' }
    const key = 'kinora.feed_audiobooks.v1.cover-owner'
    const raw = JSON.stringify([original])
    localStorage.setItem(key, raw)
    try {
      const loaded = loadFeedAudiobooks(localStorage, 'cover-owner')
      expect(loaded).toEqual([{ ...original, artworkUrl: 'https://library.example.test/cover.webp' }])
      expect(audiobookChapterTrack(loaded[0]!, loaded[0]!.chapters[0]!).artworkUrl).toBe('https://library.example.test/cover.webp')
      expect(localStorage.getItem(key)).toBe(raw)
    } finally { localStorage.removeItem(key) }
  })

  it.each([
    ' HTTPS://user:pass@library.example.test/cover.webp ',
    'file:///private/cover.webp',
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
  ])('rejects unsupported or credentialed persisted artwork and preserves the bytes: %s', async (artworkUrl) => {
    const book = await parseAudiobookFeed(xml, url)
    const key = 'kinora.feed_audiobooks.v1.cover-owner'
    const raw = JSON.stringify([{ ...book, artworkUrl }])
    localStorage.setItem(key, raw)
    try {
      expect(() => loadFeedAudiobooks(localStorage, 'cover-owner')).toThrow('Could not read the saved audiobooks.')
      expect(localStorage.getItem(key)).toBe(raw)
    } finally { localStorage.removeItem(key) }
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

describe('audiobook configured source ownership and refresh',()=>{
  it('keeps exact stable source and chapter identity on refresh and refuses changed recording under same GUID',async()=>{
    const old=await parseAudiobookFeed(xml,url)
    const fresh=await parseAudiobookFeed(xml.replace('The Harbour','The Harbour Updated'),url)
    expect(checkedFeedRefresh(old,fresh).chapters).toEqual(old.chapters)
    const changed=await parseAudiobookFeed(xml.replace('/one.flac','/different.flac'),url)
    expect(()=>checkedFeedRefresh(old,changed)).toThrow('different recording')
    expect(()=>checkedFeedRefresh(old,{...fresh,id:'ab-'+'0'.repeat(64)})).toThrow('does not match')
  })
  it('refuses stale owner snapshots and duplicate identities without replacing existing source bytes',async()=>{
    const old=await parseAudiobookFeed(xml,url)
    const key='kinora.feed_audiobooks.v1.fixture'
    localStorage.setItem(key,JSON.stringify([old]))
    try{
      const receipt=readFeedAudiobookReceipt(localStorage,'fixture')
      expect(receipt.status).toBe('ready')
      expect(replaceFeedAudiobooks(localStorage,'fixture',receipt,[],()=>false)).toBe('stale')
      const original=localStorage.getItem(key)
      expect(replaceFeedAudiobooks(localStorage,'fixture',receipt,[old,old],()=>true)).toBe('unconfirmed')
      expect(localStorage.getItem(key)).toBe(original)
      localStorage.setItem(key,JSON.stringify([{...old,title:'New owner snapshot'}]))
      expect(replaceFeedAudiobooks(localStorage,'fixture',receipt,[],()=>true)).toBe('stale')
      const current=readFeedAudiobookReceipt(localStorage,'fixture')
      expect(replaceFeedAudiobooks(localStorage,'fixture',current,[],()=>true)).toBe('saved')
      expect(loadFeedAudiobooks(localStorage,'fixture')).toEqual([])
    }finally{localStorage.removeItem(key)}
  })
})
