// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  parsePodcastXml,
  parsePodcastDuration,
  isAudioEnclosure,
} from './parser'
import {
  getPodcastSubscriptions,
  capturePodcastEpisodeReceipt,
  podcastEpisodeRoute,
  podcastEpisodeRouteCurrent,
  captureSavedPodcastResult,
  savePodcastSubscription,
  removePodcastSubscription,
  isPodcastSubscribed,
  getPodcastEpisodes,
  saveEpisodePlaybackProgress,
  getEpisodePlaybackProgress,
  podcastStorageKey,
  PODCAST_PROGRESS_STORAGE_KEY,
  PODCAST_EPISODES_STORAGE_KEY,
  PODCAST_SUBSCRIPTIONS_STORAGE_KEY,
} from '../../state/podcastSubscriptions'

describe('Podcast RSS and Atom Parser', () => {
  const sampleRssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>In Our Time: History</title>
    <link>https://www.bbc.co.uk/programmes/b006qykl</link>
    <description>Melvyn Bragg and guests discuss the history of ideas.</description>
    <itunes:author>BBC Radio 4</itunes:author>
    <itunes:image href="https://example.com/art/in-our-time.jpg"/>
    <language>en-gb</language>
    <category>History</category>
    <category>Society &amp; Culture</category>
    
    <item>
      <title>The Siege of Malta</title>
      <guid isPermaLink="false">p0123456</guid>
      <pubDate>Thu, 15 Nov 2024 10:00:00 +0000</pubDate>
      <description>Melvyn Bragg discusses the Great Siege of 1565.</description>
      <enclosure url="https://example.com/audio/malta.mp3" length="45000000" type="audio/mpeg"/>
      <itunes:duration>45:30</itunes:duration>
      <itunes:episode>12</itunes:episode>
      <itunes:season>26</itunes:season>
      <itunes:image href="https://example.com/art/malta.jpg"/>
    </item>
    
    <!-- Duplicate episode testing -->
    <item>
      <title>The Siege of Malta (Duplicate Entry)</title>
      <guid isPermaLink="false">p0123456</guid>
      <enclosure url="https://example.com/audio/malta.mp3" length="45000000" type="audio/mpeg"/>
    </item>

    <!-- Non-audio enclosure item (should be filtered) -->
    <item>
      <title>Accompanying PDF Notes</title>
      <guid>pdf-notes-1</guid>
      <enclosure url="https://example.com/docs/notes.pdf" length="1024" type="application/pdf"/>
    </item>

    <item>
      <title>The Rosetta Stone</title>
      <guid isPermaLink="false">p0789012</guid>
      <pubDate>Thu, 08 Nov 2024 10:00:00 +0000</pubDate>
      <description>Melvyn Bragg explores the discovery of the Rosetta Stone.</description>
      <enclosure url="https://example.com/audio/rosetta.m4a" length="38000000" type="audio/x-m4a"/>
      <itunes:duration>2700</itunes:duration>
    </item>
  </channel>
</rss>`

  const sampleAtomXml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Independent Science Weekly</title>
  <subtitle>Weekly physics and space explorations.</subtitle>
  <link rel="alternate" href="https://example.com/science"/>
  <logo>https://example.com/logo.png</logo>
  <author><name>Dr. Jane Doe</name></author>
  
  <entry>
    <title>Gravitational Wave Observatory Update</title>
    <id>urn:uuid:1225c695-cfb8-4ebb-aaaa-80da344efa6a</id>
    <updated>2024-11-20T18:30:02Z</updated>
    <summary>Latest interferometer detections.</summary>
    <link rel="enclosure" href="https://example.com/audio/gw.ogg" type="audio/ogg"/>
  </entry>
</feed>`

  it('parses standard RSS 2.0 with iTunes podcast tags and deduplicates episodes', () => {
    const result = parsePodcastXml(sampleRssXml, 'https://example.com/feed.xml')
    expect(result.podcast.title).toBe('In Our Time: History')
    expect(result.podcast.author).toBe('BBC Radio 4')
    expect(result.podcast.authorSource).toBe('itunes')
    expect(result.podcast.artworkUrl).toBe('https://example.com/art/in-our-time.jpg')
    expect(result.podcast.categories).toContain('History')

    // Only 2 genuine audio episodes (duplicate and PDF notes were rejected)
    expect(result.episodes.length).toBe(2)

    const ep1 = result.episodes[0]!
    expect(ep1.title).toBe('The Siege of Malta')
    expect(ep1.duration).toBe('46 min')
    expect(ep1.durationMs).toBe(2730000)
    expect(ep1.audioUrl).toBe('https://example.com/audio/malta.mp3')
    expect(ep1.mimeType).toBe('audio/mpeg')
    expect(ep1.episodeNumber).toBe(12)
    expect(ep1.seasonNumber).toBe(26)
    expect(ep1.artworkUrl).toBe('https://example.com/art/malta.jpg')

    const ep2 = result.episodes[1]!
    expect(ep2.title).toBe('The Rosetta Stone')
    expect(ep2.duration).toBe('45 min')
    expect(ep2.durationMs).toBe(2700000)
    expect(ep2.mimeType).toBe('audio/x-m4a')
  })

  it('extracts visible Atom XHTML descriptions without flattening unsafe fallback text', () => {
    const feed = `<feed xmlns="http://www.w3.org/2005/Atom">
      <title>Authored Atom</title><subtitle type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Show first</p><script>Hidden show script</script><p>Show second</p></div></subtitle>
      <entry><id>urn:first</id><title>Structured</title><summary type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>First <b>episode</b> paragraph</p><iframe>Hidden frame</iframe><object><p>Hidden object</p></object><p>Second episode paragraph</p></div></summary><content>Wrong lower-priority description</content><link rel="enclosure" href="https://fixture.invalid/one.mp3" type="audio/mpeg"/></entry>
      <entry><id>urn:second</id><title>Escaped</title><summary/><content type="html">&lt;p&gt;Escaped first&lt;/p&gt;&lt;svg&gt;&lt;title&gt;Hidden vector&lt;/title&gt;&lt;/svg&gt;&lt;p&gt;Escaped second&lt;/p&gt;</content><link rel="enclosure" href="https://fixture.invalid/two.mp3" type="audio/mpeg"/></entry>
    </feed>`
    const previous = document.body.innerHTML
    const result = parsePodcastXml(feed, 'https://fixture.invalid/feed.atom')
    expect(result.podcast.description).toBe('Show first Show second')
    expect(result.episodes.map(episode=>episode.description)).toEqual(['First episode paragraph Second episode paragraph','Escaped first Escaped second'])
    expect(result.episodes.map(episode=>episode.audioUrl)).toEqual(['https://fixture.invalid/one.mp3','https://fixture.invalid/two.mp3'])
    expect(document.body.innerHTML).toBe(previous)
  })

  it('preserves RSS content precedence, unqualified visible blocks, and encoded/ordinary descriptions', () => {
    const feed = `<rss xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
      <title>Authored RSS</title><description><p>Visible show first</p><iframe>Hidden show frame</iframe><p>Visible show second</p></description>
      <item><guid>first</guid><title>Nested</title><content:encoded><p>Visible first</p><script>Hidden script</script><object>Hidden object</object>&lt;script&gt;Hidden encoded <!-- ignored -->script<foreign xmlns="urn:foreign">Hidden foreign</foreign> payload&lt;/script&gt;&lt;p&gt;Visible encoded middle&lt;/p&gt;<p>Visible second</p></content:encoded><itunes:summary>Wrong lower-priority summary</itunes:summary><description>Wrong lower-priority description</description><enclosure url="https://fixture.invalid/one.mp3" type="audio/mpeg"/></item>
      <item><guid>second</guid><title>Encoded</title><content:encoded>&lt;p&gt;Encoded first&lt;/p&gt;&lt;form&gt;Hidden form&lt;/form&gt;&lt;p&gt;Encoded second&lt;/p&gt;</content:encoded><description>Wrong lower-priority description</description><enclosure url="https://fixture.invalid/two.mp3" type="audio/mpeg"/></item>
      <item><guid>third</guid><title>Plain</title><description>Plain &amp; readable description</description><enclosure url="https://fixture.invalid/three.mp3" type="audio/mpeg"/></item>
    </channel></rss>`
    const result = parsePodcastXml(feed, 'https://fixture.invalid/feed.rss')
    expect(result.podcast.description).toBe('Visible show first Visible show second')
    expect(result.episodes.map(episode=>episode.description)).toEqual(['Visible first Visible encoded middle Visible second','Encoded first Encoded second','Plain & readable description'])
  })

  it('keeps a renamed feed distinct from another feed with the same title', () => {
    const original = parsePodcastXml(sampleRssXml, 'https://example.com/feed.xml')
    const renamed = parsePodcastXml(sampleRssXml.replace('In Our Time: History', 'New title'), 'https://example.com/feed.xml#preview')
    const another = parsePodcastXml(sampleRssXml, 'https://another.example/feed.xml')
    expect(renamed.podcast.id).toBe(original.podcast.id)
    expect(renamed.episodes[0]?.id).toBe(original.episodes[0]?.id)
    expect(another.podcast.id).not.toBe(original.podcast.id)
    expect(another.episodes[0]?.id).not.toBe(original.episodes[0]?.id)
  })

  it('keeps feed-level publisher, description and cover separate from RSS and Atom episode metadata', () => {
    const source = 'https://owner.example/podcasts/feed.xml'
    const rss = (channelIdentity: string) => `<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
      ${channelIdentity}
      <item><title>Guest episode</title><description>Episode description, not a publisher</description>
        <itunes:author>Episode guest</itunes:author><itunes:image href="episode.png"/><category>Episode category</category>
        <guid>episode-one</guid><enclosure url="episode.m4a" type="audio/mp4"/>
      </item></channel></rss>`
    const atom = (feedIdentity: string) => `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
      ${feedIdentity}
      <entry><title>Guest episode</title><author><name>Episode guest</name></author>
        <summary>Episode description, not a publisher</summary><logo>episode-only.png</logo>
        <itunes:image href="episode.png"/><link rel="alternate" href="episode-only.html"/>
        <id>urn:episode-one</id><link rel="enclosure" href="episode.m4a" type="audio/mp4"/>
      </entry></feed>`
    for (const [xml, fallback] of [[rss(''), 'Untitled Podcast'], [atom(''), 'Atom Feed']] as const) {
      const result = parsePodcastXml(xml, source)
      expect(result.podcast).toMatchObject({ title: fallback, author: undefined, description: '', artworkUrl: null, link: source })
      expect(result.podcast.categories).not.toContain('Episode category')
      expect(result.episodes).toHaveLength(1)
      expect(result.episodes[0]).toMatchObject({
        title: 'Guest episode', description: 'Episode description, not a publisher',
        artworkUrl: 'https://owner.example/podcasts/episode.png', audioUrl: 'https://owner.example/podcasts/episode.m4a',
      })
    }
    const rssEditorOnly = parsePodcastXml(rss('<title>Editor is not author</title><description>Show summary</description><managingEditor>editor-contact@example.test (Contact only)</managingEditor><webMaster>technical@example.test</webMaster>'), source)
    expect(rssEditorOnly.podcast.author).toBeUndefined()
    expect(rssEditorOnly.podcast.authorSource).toBeUndefined()
    expect(rssEditorOnly.podcast.description).toBe('Show summary')
    expect(rssEditorOnly.episodes[0]?.description).toBe('Episode description, not a publisher')
    expect(JSON.stringify(rssEditorOnly)).not.toContain('editor-contact@example.test')
    const rssOwned = parsePodcastXml(rss('<title>Confirmed show</title><description>Show summary</description><managingEditor>editor-contact@example.test</managingEditor><itunes:author>Actual publisher</itunes:author><itunes:image href="show.png"/>'), source)
    const atomOwned = parsePodcastXml(atom('<title>Confirmed show</title><subtitle>Show summary</subtitle><author><name>Actual publisher</name></author><logo>show.png</logo>'), source)
    expect(rssOwned.podcast.authorSource).toBe('itunes')
    expect(atomOwned.podcast.authorSource).toBe('atom')
    for (const result of [rssOwned, atomOwned]) {
      expect(result.podcast).toMatchObject({ title: 'Confirmed show', description: 'Show summary', author: 'Actual publisher',
        artworkUrl: 'https://owner.example/podcasts/show.png' })
      expect(result.episodes[0]!.artworkUrl).toBe('https://owner.example/podcasts/episode.png')
    }
  })

  it('accepts prefixed Atom but never lets foreign or nested extension metadata own feed or enclosure identity', () => {
    const source = 'https://owner.example/podcasts/feed.xml'
    const xml = `<a:feed xmlns:a="http://www.w3.org/2005/Atom" xmlns:i="http://www.itunes.com/dtds/podcast-1.0.dtd">
      <title xmlns="urn:foreign">Impostor show</title><subtitle xmlns="urn:foreign">Impostor description</subtitle>
      <author xmlns="urn:foreign"><name>Impostor publisher</name></author>
      <logo xmlns="urn:foreign">wrong.png</logo><link xmlns="urn:foreign" rel="alternate" href="wrong.html"/>
      <a:title>Actual show</a:title><a:subtitle>Actual summary</a:subtitle>
      <a:author><name xmlns="urn:foreign">Nested impostor</name><a:name>Actual publisher</a:name></a:author>
      <a:logo>correct.png</a:logo><a:link rel="alternate" href="correct.html"/>
      <entry xmlns="urn:foreign"><title>Fake entry</title><link rel="enclosure" href="wrong.m4a"/></entry>
      <a:entry><title xmlns="urn:foreign">Wrong episode</title><a:title>Actual episode</a:title>
        <a:id>urn:correct</a:id><a:summary>Actual episode text</a:summary>
        <link xmlns="urn:foreign" rel="enclosure" href="wrong.m4a" type="audio/mp4"/>
        <a:link rel="enclosure" href="https://bad:secret@owner.example/unsafe.m4a" type="audio/mp4"/>
        <a:link rel="enclosure" href="correct.m4a" type="audio/mp4"/>
        <i:image href="episode.png"/></a:entry></a:feed>`
    const result = parsePodcastXml(xml, source)
    expect(result.podcast).toMatchObject({ title: 'Actual show', author: 'Actual publisher', description: 'Actual summary',
      artworkUrl: 'https://owner.example/podcasts/correct.png', link: 'correct.html' })
    expect(result.episodes).toHaveLength(1)
    expect(result.episodes[0]).toMatchObject({ title: 'Actual episode', description: 'Actual episode text', guid: 'urn:correct',
      audioUrl: 'https://owner.example/podcasts/correct.m4a', artworkUrl: 'https://owner.example/podcasts/episode.png' })
    expect(() => parsePodcastXml('<feed xmlns="urn:foreign"><title>Impostor</title></feed>', source)).toThrow('Unsupported podcast feed')
  })

  it('requires a direct unnamespaced RSS channel and ignores foreign RSS fields and spoofed iTunes prefixes', () => {
    const source = 'https://owner.example/podcasts/feed.xml'
    const xml = `<rss xmlns:itunes="urn:foreign" xmlns:official="http://www.itunes.com/dtds/podcast-1.0.dtd">
      <extension><channel><title>Nested impostor</title><item><enclosure url="wrong.m4a"/></item></channel></extension>
      <channel xmlns="urn:foreign"><title>Foreign impostor</title></channel>
      <channel><title xmlns="urn:foreign">Wrong title</title><title>Actual show</title>
        <itunes:author>Impostor publisher</itunes:author><official:author>Actual publisher</official:author>
        <description xmlns="urn:foreign">Wrong description</description><description>Actual summary</description>
        <itunes:image href="wrong.png"/><official:image href="show.png"/>
        <item xmlns="urn:foreign"><title>Foreign episode</title><enclosure url="wrong.m4a"/></item>
        <item><title>Actual episode</title><guid>correct</guid>
          <enclosure xmlns="urn:foreign" url="wrong.m4a" type="audio/mp4"/>
          <extension><enclosure url="nested.m4a" type="audio/mp4"/></extension>
          <enclosure url="file:///not-allowed.m4a" type="audio/mp4"/>
          <enclosure url="correct.m4a" type="audio/mp4"/><official:image href="episode.png"/>
        </item></channel></rss>`
    const result = parsePodcastXml(xml, source)
    expect(result.podcast).toMatchObject({ title: 'Actual show', author: 'Actual publisher', description: 'Actual summary',
      artworkUrl: 'https://owner.example/podcasts/show.png' })
    expect(result.episodes).toHaveLength(1)
    expect(result.episodes[0]).toMatchObject({ title: 'Actual episode', guid: 'correct',
      audioUrl: 'https://owner.example/podcasts/correct.m4a', artworkUrl: 'https://owner.example/podcasts/episode.png' })
    expect(() => parsePodcastXml('<rss><extension><channel><title>Nested impostor</title></channel></extension></rss>', source)).toThrow('missing <channel>')
    expect(() => parsePodcastXml('<rss><channel xmlns="urn:foreign"><title>Foreign impostor</title></channel></rss>', source)).toThrow('missing <channel>')
    // Legacy Atom without an explicit namespace remains compatible only with unnamespaced direct children.
    const legacy = parsePodcastXml('<feed><title xmlns="urn:foreign">Wrong</title><title>Legacy</title><entry><title>Episode</title><link rel="enclosure" href="legacy.m4a"/></entry></feed>', source)
    expect(legacy.podcast.title).toBe('Legacy')
    expect(legacy.episodes[0]?.audioUrl).toBe('https://owner.example/podcasts/legacy.m4a')
  })

  it('parses Atom podcast feeds correctly', () => {
    const result = parsePodcastXml(sampleAtomXml, 'https://example.com/atom.xml')
    expect(result.podcast.title).toBe('Independent Science Weekly')
    expect(result.podcast.author).toBe('Dr. Jane Doe')
    expect(result.podcast.artworkUrl).toBe('https://example.com/logo.png')
    expect(result.episodes.length).toBe(1)
    expect(result.episodes[0]!.audioUrl).toBe('https://example.com/audio/gw.ogg')
  })

  it('reads a supported RSS enclosure after attachments and resolves distinct show and episode covers', () => {
    const xml = `<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
      <title>Observed RSS</title><itunes:image href="file:///outside.png"/>
      <image><url>../art/show.png</url></image>
      <item><title>Episode with attachments</title><guid>rss-a</guid>
        <enclosure url="notes.pdf" type="application/pdf"/>
        <enclosure url="../owned/episode.wav#part" type="audio/wav" length="800"/>
        <enclosure url="../other/newer.wav" type="audio/wav"/>
        <itunes:image href="../art/episode.png"/>
      </item>
      <item><title>Only a document</title><enclosure url="notes.pdf" type="application/pdf"/></item>
    </channel></rss>`
    const result = parsePodcastXml(xml, 'https://author.example/feeds/demo.xml')
    expect(result.podcast.artworkUrl).toBe('https://author.example/art/show.png')
    expect(result.episodes).toHaveLength(1)
    expect(result.episodes[0]).toMatchObject({
      guid: 'rss-a',
      audioUrl: 'https://author.example/owned/episode.wav',
      artworkUrl: 'https://author.example/art/episode.png',
      fileSize: 800,
    })
  })

  it('reads Atom audio after a declared image, uses the safe cover fallback, and rejects invalid sizes', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
      <title>Observed Atom</title><logo>https://user@other.example/private.png</logo><icon>icons/podcast.png</icon>
      <entry><id>urn:demo:pod-a</id><title>Episode with cover attachment</title>
        <link rel="enclosure" href="picture.png" type="image/png"/>
        <link rel="enclosure" href="../streams/episode.opus" type="audio/opus" length="12bad"/>
        <itunes:image href="file:///outside.png"/>
      </entry>
      <entry><id>urn:demo:pod-non-audio</id><title>Image only</title>
        <link rel="enclosure" href="picture.png" type="image/png"/>
      </entry>
    </feed>`
    const result = parsePodcastXml(xml, 'https://author.example/feeds/demo.xml')
    expect(result.podcast.artworkUrl).toBe('https://author.example/feeds/icons/podcast.png')
    expect(result.episodes).toHaveLength(1)
    expect(result.episodes[0]).toMatchObject({
      guid: 'urn:demo:pod-a',
      audioUrl: 'https://author.example/streams/episode.opus',
      artworkUrl: 'https://author.example/feeds/icons/podcast.png',
      fileSize: null,
    })
  })

  it('correctly validates audio enclosures and rejects non-audio links', () => {
    expect(isAudioEnclosure('audio/mpeg', 'https://example.com/audio.mp3')).toBe(true)
    expect(isAudioEnclosure('audio/x-m4a', 'https://example.com/audio.m4a')).toBe(true)
    expect(isAudioEnclosure('application/ogg', 'https://example.com/audio.ogg')).toBe(true)
    expect(isAudioEnclosure('video/mp4', 'https://example.com/audio.mp3')).toBe(true) // Extension check
    expect(isAudioEnclosure('application/pdf', 'https://example.com/notes.pdf')).toBe(false)
    expect(isAudioEnclosure('text/html', 'https://example.com/index.html')).toBe(false)
  })

  it('parses duration formats into formatted text and milliseconds', () => {
    expect(parsePodcastDuration('3600')).toEqual({ text: '60 min', ms: 3600000 })
    expect(parsePodcastDuration('01:30:00')).toEqual({ text: '90 min', ms: 5400000 })
    expect(parsePodcastDuration('25:10')).toEqual({ text: '25 min', ms: 1510000 })
    expect(parsePodcastDuration(null)).toEqual({ text: 'Unknown duration', ms: null })
  })

  it('throws descriptive error on malformed XML documents', () => {
    expect(() => parsePodcastXml('<invalid <xml', 'https://example.com/broken.xml')).toThrow(
      'Malformed XML document',
    )
  })
})

describe('Podcast Subscription and Progress Store', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  const testFeed = {
    id: 'pod-history-test',
    feedUrl: 'https://example.com/history.xml',
    title: 'History Test Podcast',
    description: 'A test podcast',
    categories: ['History'],
    episodesCount: 1,
  }

  const testEpisode = {
    id: 'pod-history-test-ep-1',
    podcastId: 'pod-history-test',
    guid: 'ep-guid-1',
    title: 'Episode 1',
    description: 'First episode description',
    publishedDate: '2024-11-20',
    duration: '30 min',
    audioUrl: 'https://example.com/ep1.mp3',
    mimeType: 'audio/mpeg',
  }

  it('manages podcast subscriptions and persists cached episodes', () => {
    expect(getPodcastSubscriptions().length).toBe(0)
    expect(isPodcastSubscribed('https://example.com/history.xml')).toBe(false)

    savePodcastSubscription(testFeed, [testEpisode])
    expect(getPodcastSubscriptions().length).toBe(1)
    expect(isPodcastSubscribed('https://example.com/history.xml')).toBe(true)
    expect(isPodcastSubscribed('pod-history-test')).toBe(true)

    const cached = getPodcastEpisodes('pod-history-test')
    expect(cached.length).toBe(1)
    expect(cached[0]!.title).toBe('Episode 1')

    removePodcastSubscription('pod-history-test')
    expect(getPodcastSubscriptions().length).toBe(0)
    expect(getPodcastEpisodes('pod-history-test').length).toBe(0)
  })

  it('rejects duplicate GUIDs and cross-source playback IDs before committing',()=>{
    expect(savePodcastSubscription(testFeed,[testEpisode,{...testEpisode,id:'other',audioUrl:'https://example.com/other.mp3'}])).toBe(false)
    expect(savePodcastSubscription(testFeed,[testEpisode])).toBe(true)
    const peer={...testFeed,id:'other',feedUrl:'https://example.com/other.xml'}
    expect(savePodcastSubscription(peer,[{...testEpisode,podcastId:peer.id}])).toBe(false)
    expect(getPodcastEpisodes(testFeed.id)).toEqual([testEpisode])
  })

  it('retires old route and rendered receipt after same-byte owner replacement observed by storage',()=>{
    expect(savePodcastSubscription(testFeed,[testEpisode])).toBe(true)
    const receipt=capturePodcastEpisodeReceipt('default',testFeed.feedUrl)!
    const route=new URL(podcastEpisodeRoute('default',testFeed.id,testEpisode.id,11),'https://fixture.invalid')
    expect(receipt.current()).toBe(true)
    expect(podcastEpisodeRouteCurrent('default',11,route.searchParams)).toBe(true)
    expect(podcastEpisodeRouteCurrent('default',12,route.searchParams)).toBe(false)
    expect(podcastEpisodeRouteCurrent('other',11,route.searchParams)).toBe(false)
    window.dispatchEvent(new StorageEvent('storage',{key:podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY)}))
    expect(receipt.current()).toBe(false)
    expect(podcastEpisodeRouteCurrent('default',11,route.searchParams)).toBe(false)
  })

  it('binds post-save result to the exact committed generation and original stable ID',()=>{
    let committed:object|undefined
    expect(savePodcastSubscription(testFeed,[testEpisode],'default',()=>true,epoch=>{committed=epoch})).toBe(true)
    expect(captureSavedPodcastResult('default',testFeed,[testEpisode],undefined,committed)?.subscription.id).toBe(testFeed.id)
    expect(captureSavedPodcastResult('default',{...testFeed,id:'foreign'},[testEpisode],undefined,committed)).toBeNull()
    expect(savePodcastSubscription(testFeed,[testEpisode])).toBe(true)
    expect(captureSavedPodcastResult('default',testFeed,[testEpisode],undefined,committed)).toBeNull()
  })

  it('does not blindly roll back foreign bytes during an interrupted browser write',()=>{
    const subKey=podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY),epKey=podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY)
    const set=localStorage.setItem.bind(localStorage)
    const foreign=JSON.stringify([{...testFeed,id:'foreign',feedUrl:'https://example.com/foreign.xml'}])
    const write=vi.spyOn(localStorage,'setItem').mockImplementation((key,value)=>{
      if(key===epKey){set(subKey,foreign);throw Error('interrupted')}
      set(key,value)
    })
    try{
      expect(savePodcastSubscription(testFeed,[testEpisode])).toBe(false)
      expect(localStorage.getItem(subKey)).toBe(foreign)
    }finally{write.mockRestore()}
  })

  it('keeps the original subscription and indexed episodes on either single-key removal refusal', () => {
    const subKey = podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY)
    const epKey = podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY)
    expect(savePodcastSubscription(testFeed, [testEpisode])).toBe(true)
    const peer = { ...testFeed, id: 'peer', feedUrl: 'https://example.com/peer.xml' }
    expect(savePodcastSubscription(peer, [{ ...testEpisode, id: 'peer-ep', podcastId: peer.id }])).toBe(true)
    expect(saveEpisodePlaybackProgress(testEpisode.id, 1234)).toBe(true)
    const before = [subKey, epKey, PODCAST_PROGRESS_STORAGE_KEY].map(key => localStorage.getItem(key))
    const set = localStorage.setItem.bind(localStorage)
    for (const rejected of [epKey, subKey]) {
      const write = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key === rejected) throw new Error('Authored removal refusal')
        set(key, value)
      })
      try {
        expect(removePodcastSubscription(testFeed.id)).toBe(false)
        expect([subKey, epKey, PODCAST_PROGRESS_STORAGE_KEY].map(key => localStorage.getItem(key))).toEqual(before)
      } finally { write.mockRestore() }
    }
    expect(removePodcastSubscription(testFeed.id)).toBe(true)
    expect(getPodcastSubscriptions().map(item => item.id)).toEqual([peer.id])
    expect(getPodcastEpisodes(testFeed.id)).toEqual([])
    expect(getPodcastEpisodes(peer.id)).toHaveLength(1)
    expect(localStorage.getItem(PODCAST_PROGRESS_STORAGE_KEY)).toBe(before[2])
    expect(removePodcastSubscription('missing')).toBe(false)
  })

  it('reports when a subscription could not be persisted', () => {
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('quota') })
    expect(savePodcastSubscription(testFeed, [testEpisode])).toBe(false)
    write.mockRestore()
    expect(getPodcastSubscriptions()).toEqual([])
  })

  it('rolls back subscription metadata if the episode cache write fails', () => {
    const originalWrite = localStorage.setItem.bind(localStorage)
    let writes = 0
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      writes++
      if (writes === 2) throw new Error('quota')
      originalWrite(key, value)
    })

    expect(savePodcastSubscription(testFeed, [testEpisode])).toBe(false)
    write.mockRestore()
    expect(getPodcastSubscriptions()).toEqual([])
    expect(getPodcastEpisodes('pod-history-test')).toEqual([])
  })

  it('saves and retrieves episode playback progress', () => {
    expect(getEpisodePlaybackProgress('pod-history-test-ep-1')).toBeNull()

    saveEpisodePlaybackProgress('pod-history-test-ep-1', 45000, false)
    const prog = getEpisodePlaybackProgress('pod-history-test-ep-1')
    expect(prog).not.toBeNull()
    expect(prog?.positionMs).toBe(45000)
    expect(prog?.isFinished).toBe(false)

    saveEpisodePlaybackProgress('pod-history-test-ep-1', 1800000, true)
    const finishedProg = getEpisodePlaybackProgress('pod-history-test-ep-1')
    expect(finishedProg?.isFinished).toBe(true)
  })

  it('reports refused episode status storage and preserves both profiles until a real retry', () => {
    const episodeId = 'owned-status-change'
    const ownerKey = podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, 'profile-a')
    const guestKey = podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, 'profile-b')
    saveEpisodePlaybackProgress(episodeId, 34_000, false, 'profile-a')
    saveEpisodePlaybackProgress(episodeId, 82_000, false, 'profile-b')
    const before = localStorage.getItem(ownerKey)
    const guest = localStorage.getItem(guestKey)
    const setItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === ownerKey) throw new Error('Owned storage refusal')
      setItem(key, value)
    })
    try {
      expect(saveEpisodePlaybackProgress(episodeId, 0, true, 'profile-a')).toBe(false)
      expect(localStorage.getItem(ownerKey)).toBe(before)
      expect(localStorage.getItem(guestKey)).toBe(guest)
      expect(getEpisodePlaybackProgress(episodeId, 'profile-a')?.isFinished).toBe(false)
    } finally {
      write.mockRestore()
    }
    expect(saveEpisodePlaybackProgress(episodeId, 0, true, 'profile-a')).toBe(true)
    expect(getEpisodePlaybackProgress(episodeId, 'profile-a')?.isFinished).toBe(true)
    expect(localStorage.getItem(guestKey)).toBe(guest)
  })

  it('preserves legacy feed and progress IDs when a refreshed feed has new identity metadata', () => {
    savePodcastSubscription(testFeed, [testEpisode])
    saveEpisodePlaybackProgress(testEpisode.id, 12000)
    savePodcastSubscription({ ...testFeed, id: 'new-stable-feed-id', title: 'Renamed Show' }, [
      { ...testEpisode, id: 'new-stable-episode-id', podcastId: 'new-stable-feed-id' },
    ])
    expect(getPodcastSubscriptions().map(({ id, title }) => ({ id, title }))).toEqual([{ id: testFeed.id, title: 'Renamed Show' }])
    expect(getPodcastEpisodes(testFeed.id)[0]?.id).toBe(testEpisode.id)
    expect(getEpisodePlaybackProgress(testEpisode.id)?.positionMs).toBe(12000)
  })

  it('does not expose foreign episode metadata through another show cache slot', () => {
    expect(savePodcastSubscription(testFeed, [testEpisode], 'profile-owner')).toBe(true)
    const foreign = { ...testEpisode, id: 'foreign-episode', podcastId: 'other-show', title: 'Unrelated episode', description: 'Unrelated description' }
    const key = podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, 'profile-owner')
    const admitted=localStorage.getItem(key)!
    expect(getPodcastEpisodes(testFeed.id, 'profile-owner')).toEqual([testEpisode])
    const mixed=JSON.stringify({[testFeed.id]:[testEpisode, foreign]})
    localStorage.setItem(key,mixed)
    // A mixed-owner cache slot is unconfirmed as a whole; never silently
    // filter it into a supposedly complete, usable source receipt.
    expect(getPodcastEpisodes(testFeed.id, 'profile-owner')).toEqual([])
    expect(getPodcastEpisodes('other-show', 'profile-owner')).toEqual([])
    expect(getPodcastEpisodes(testFeed.id, 'other-profile')).toEqual([])
    expect(localStorage.getItem(key)).toBe(mixed)
    // An explicitly restored exact owner slot is readable again.
    localStorage.setItem(key,admitted)
    expect(getPodcastEpisodes(testFeed.id, 'profile-owner')).toEqual([testEpisode])
    const subsKey = podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, 'profile-owner')
    const owned = getPodcastSubscriptions('profile-owner')[0]!
    localStorage.setItem(subsKey, JSON.stringify([owned,{...owned,feedUrl:'https://other.example.test/feed.xml'}]))
    expect(getPodcastEpisodes(testFeed.id, 'profile-owner')).toEqual([])
  })

  it('keeps subscriptions, episode caches, and progress within each profile', () => {
    savePodcastSubscription(testFeed, [testEpisode])
    saveEpisodePlaybackProgress(testEpisode.id, 12000, false)
    savePodcastSubscription({ ...testFeed, id: 'profile-podcast', title: 'Private feed' }, [{ ...testEpisode, podcastId: 'profile-podcast' }], 'profile-a')
    saveEpisodePlaybackProgress(testEpisode.id, 45000, false, 'profile-a')

    expect(getPodcastSubscriptions().map((subscription) => subscription.id)).toEqual([testFeed.id])
    expect(getPodcastSubscriptions('profile-a').map((subscription) => subscription.id)).toEqual(['profile-podcast'])
    expect(getPodcastSubscriptions('profile-b')).toEqual([])
    expect(getPodcastEpisodes('profile-podcast', 'profile-a')).toEqual([{ ...testEpisode, podcastId: 'profile-podcast' }])
    expect(getEpisodePlaybackProgress(testEpisode.id)?.positionMs).toBe(12000)
    expect(getEpisodePlaybackProgress(testEpisode.id, 'profile-a')?.positionMs).toBe(45000)
    expect(getEpisodePlaybackProgress(testEpisode.id, 'profile-b')).toBeNull()
  })

  it('skips malformed progress and preserves valid rows on the next save', () => {
    const key = podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY, 'profile-a')
    localStorage.setItem(key, JSON.stringify({
      kept: { positionMs: 12_000, isFinished: false, updatedAt: '2026-12-08T00:00:00.000Z' },
      broken: { positionMs: 'later', isFinished: false, updatedAt: '2026-12-08T00:00:00.000Z' },
    }))

    expect(getEpisodePlaybackProgress('broken', 'profile-a')).toBeNull()
    expect(getEpisodePlaybackProgress('kept', 'profile-a')?.positionMs).toBe(12_000)
    saveEpisodePlaybackProgress('next', 25_000, false, 'profile-a')
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual({
      kept: { positionMs: 12_000, isFinished: false, updatedAt: '2026-12-08T00:00:00.000Z' },
      next: { positionMs: 25_000, isFinished: false, updatedAt: expect.any(String) },
    })
  })
})
