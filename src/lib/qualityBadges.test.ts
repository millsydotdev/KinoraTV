import { describe, expect, it } from 'vitest'
import {
  audioFromMetadata,
  codecFromString,
  deriveAudioBadges,
  deriveChannelBadges,
  deriveLiveStreamBadges,
  deriveStreamBadgeEvidence,
  deriveMediaBadges,
  formatBitrate,
  framerateFromNumber,
  hdrFromMetadata,
  resolutionFromDimensions,
} from './qualityBadges'
import { parseChannelMetadata } from './cleanTitle'
import type { Channel } from '../data/types'
import type { Tracks } from './playback'

const EMPTY_TRACKS: Tracks = {
  audio: [],
  audioId: -1,
  subtitles: [],
  subtitleId: -1,
  levels: [],
  levelId: -1,
  activeLevelId: -1,
}

function makeChannel(overrides: Partial<Channel> = {}): Channel {
  return {
    id: 'ch-1',
    number: 1,
    name: 'Test Channel',
    group: 'General',
    categories: ['General'],
    logoUrl: null,
    streamUrl: null,
    sourceId: null,
    tvgId: null,
    hd: false,
    mark: { text: 'TC', tone: '#334155' },
    ...overrides,
  }
}

describe('qualityBadges', () => {
  describe('resolutionFromDimensions', () => {
    it('maps real pixel dimensions accurately across all tiers', () => {
      expect(resolutionFromDimensions(7680, 4320)).toBe('8K')
      expect(resolutionFromDimensions(3840, 2160)).toBe('4K')
      expect(resolutionFromDimensions(2160, 3840)).toBe('4K')
      expect(resolutionFromDimensions(7680, 2160)).toBe('4K')
      expect(resolutionFromDimensions(7680, 720)).toBe('720p')
      expect(resolutionFromDimensions(0, 4320)).toBeNull()
      expect(resolutionFromDimensions(Infinity, 0)).toBeNull()
      expect(resolutionFromDimensions(2560, 1440)).toBe('1440p')
      expect(resolutionFromDimensions(1920, 1080)).toBe('1080p')
      expect(resolutionFromDimensions(1280, 720)).toBe('720p')
      expect(resolutionFromDimensions(720, 576)).toBe('SD')
      expect(resolutionFromDimensions(0, 0)).toBeNull()
      expect(resolutionFromDimensions(undefined, undefined)).toBeNull()
    })
  })

  describe('codecFromString, hdrFromMetadata, audioFromMetadata, framerateFromNumber', () => {
    it('detects RFC 6381 video codecs accurately', () => {
      expect(codecFromString('av01.0.08M.08')).toBe('AV1')
      expect(codecFromString('hvc1.1.6.L120.90')).toBe('HEVC')
      expect(codecFromString('hev1.2.4.L150.B0')).toBe('HEVC')
      expect(codecFromString('avc1.640028')).toBe('AVC')
      expect(codecFromString('vp09.00.41.08')).toBe('VP9')
      expect(codecFromString('unknown')).toBeNull()
    })

    it('distinguishes a generic PQ HDR signal from named HDR formats', () => {
      expect(hdrFromMetadata('dvh1.05.06', 'PQ', null)).toBe('Dolby Vision')
      expect(hdrFromMetadata('hvc1.2.4.L150.B0', 'PQ', null)).toBe('HDR')
      expect(hdrFromMetadata('hvc1.2.4.L150.B0', 'HLG', null)).toBe('HLG')
      expect(hdrFromMetadata(null, null, 'Feature Film HDR10+')).toBe('HDR10+')
      expect(hdrFromMetadata(null, 'SDR', 'Plain Broadcast')).toBeNull()
    })

    it('detects audio codecs and surround layouts honestly', () => {
      expect(audioFromMetadata('ec-3+joc')).toBe('Object audio')
      expect(audioFromMetadata('ec-3')).toBe('E-AC-3')
      expect(audioFromMetadata('mp4a.69')).toBeNull()
      expect(audioFromMetadata('mp4a.40.2')).toBe('AAC')
      expect(audioFromMetadata('opus')).toBe('Opus')
      expect(audioFromMetadata(null, ['English (5.1 Surround)'])).toBe('5.1')
      expect(audioFromMetadata(null, ['English (Dolby Atmos)'])).toBe('Object audio')
      expect(audioFromMetadata(null, ['Mono'])).toBe('Mono')
    })

    it('detects high framerates only when >= 48fps', () => {
      expect(framerateFromNumber(120)).toBe('120fps')
      expect(framerateFromNumber(59.94)).toBe('60fps')
      expect(framerateFromNumber(50)).toBe('50fps')
      expect(framerateFromNumber(25)).toBeNull()
      expect(framerateFromNumber(null)).toBeNull()
    })
  })

  describe('deriveLiveStreamBadges', () => {
    it('prefers live detected video dimensions and HLS manifest telemetry over channel name tags', () => {
      const tracks: Tracks = {
        audio: [
          { id: 0, label: 'English', lang: 'en', audioCodec: 'ec-3', audioChannels: '6' },
          { id: 1, label: 'French', lang: 'fr', audioCodec: 'mp4a.40.2', audioChannels: '2' },
        ],
        audioId: 0,
        activeAudioId: 0,
        subtitles: [{ id: 0, label: 'English CC', lang: 'en' }],
        subtitleId: -1,
        levels: [
          {
            id: 0,
            width: 3840,
            height: 2160,
            bitrate: 14_500_000,
            videoCodec: 'hvc1.2.4.L150.B0',
            audioCodec: 'ec-3',
            videoRange: 'HLG',
            frameRate: 50,
          },
        ],
        levelId: -1,
        activeLevelId: 0,
      }

      const badges = deriveLiveStreamBadges({
        videoWidth: 3840,
        videoHeight: 2160,
        tracks,
        channel: makeChannel({ name: 'UK: Sports Channel SD', hd: false }),
        hasRealStream: true,
      })

      expect(badges).toEqual(['4K', 'HLG', '50fps', 'HEVC', 'E-AC-3', '6 channels', 'Multi-Audio', 'Subtitles'])
      // User selection changes immediately; stream evidence changes only after the observed switch.
      expect(deriveLiveStreamBadges({ tracks: { ...tracks, audioId: 1 }, hasRealStream: true }))
        .toEqual(badges)
      expect(deriveLiveStreamBadges({ tracks: { ...tracks, audioId: 1, activeAudioId: 1 }, hasRealStream: true }))
        .toEqual(['4K', 'HLG', '50fps', 'HEVC', 'AAC', 'Stereo', 'Multi-Audio', 'Subtitles'])
      expect(deriveLiveStreamBadges({ tracks: { ...tracks, activeAudioId: -1 }, hasRealStream: true }))
        .toEqual(['4K', 'HLG', '50fps', 'HEVC', 'Multi-Audio', 'Subtitles'])
    })

    it('prefers the rendered level to a pending request and labels JOC separately from output', () => {
      const tracks: Tracks = {
        ...EMPTY_TRACKS,
        audio: [{ id: 1, label: 'English', lang: 'en', audioCodec: 'ec-3', audioChannels: '16/JOC' }],
        audioId: 1,
        activeAudioId: 1,
        levels: [{ id: 0, height: 1080, width: 1920 }, { id: 1, height: 4320, width: 7680 }],
        levelId: 1,
        activeLevelId: 0,
      }
      expect(deriveLiveStreamBadges({ tracks, hasRealStream: true })).toEqual(['1080p', 'E-AC-3', 'Object audio'])
      expect(deriveLiveStreamBadges({ tracks, hasRealStream: false, videoWidth: 7680, videoHeight: 4320 })).toEqual([])
      expect(deriveLiveStreamBadges({ tracks: { ...tracks, activeLevelId: -1 }, hasRealStream: true }))
        .not.toContain('8K')
      const unknownCodec = { ...tracks, audio: [{ ...tracks.audio[0]!, audioCodec: undefined }] }
      expect(deriveLiveStreamBadges({ tracks: unknownCodec, hasRealStream: true })).toEqual(['1080p', 'Object audio'])
      const ambiguousCodec = { ...EMPTY_TRACKS, levels: [{ id: 0, height: 720, width: 1280, audioCodec: 'ec-3,mp4a.40.2' }], activeLevelId: 0 }
      expect(deriveLiveStreamBadges({ tracks: ambiguousCodec, hasRealStream: true })).toEqual(['720p'])
    })

    it('never invents 4K, HDR, Atmos, or HEVC on plain streams with no metadata', () => {
      const badges = deriveLiveStreamBadges({
        videoWidth: 0,
        videoHeight: 0,
        tracks: EMPTY_TRACKS,
        channel: makeChannel({ name: 'Community Television', hd: false }),
        hasRealStream: true,
      })
      expect(badges).toEqual([])
    })

    it('does not present static channel tags as detected facts for a real stream without telemetry', () => {
      const badges = deriveLiveStreamBadges({
        videoWidth: 0,
        videoHeight: 0,
        tracks: EMPTY_TRACKS,
        channel: makeChannel({ name: 'Sports 4K HDR10 HEVC 50fps Dolby Atmos', hd: true }),
        title: 'Sports 4K HDR10 HEVC 50fps Dolby Atmos',
        hasRealStream: true,
      })
      expect(badges).toEqual([])
    })
  })

  it('labels decoded pixels separately from advertised codec and track metadata', () => {
    const tracks: Tracks = { ...EMPTY_TRACKS, activeLevelId: 0, levels: [
      { height:2160,width:3840,bitrate:1000000,videoCodec:'hvc1',audioCodec:'ac-3' } as Tracks['levels'][number],
    ] }
    const decoded = deriveStreamBadgeEvidence({ hasRealStream:true, videoWidth:640,videoHeight:360,tracks })
    expect(decoded).toContainEqual({format:'SD',evidence:'decoded'})
    expect(decoded).not.toContainEqual({format:'4K',evidence:'decoded'})
    expect(decoded).toContainEqual({format:'HEVC',evidence:'advertised'})
    expect(deriveStreamBadgeEvidence({hasRealStream:true,tracks})).toContainEqual({format:'4K',evidence:'advertised'})
    expect(deriveStreamBadgeEvidence({hasRealStream:false,tracks})).toEqual([])
  })

  describe('deriveChannelBadges', () => {
    it('does not infer Live or HD when a channel has no format metadata', () => {
      const sdChannel = makeChannel({ name: 'Local News', hd: false })
      expect(deriveChannelBadges(sdChannel)).toEqual([])
    })

    it('displays the provider flag and catch-up without parsing an untrusted channel name', () => {
      const ch = makeChannel({ name: 'UK: Sports 4K HDR 50fps [HEVC] [5.1]', hd: true, tvArchive: 1 })
      expect(deriveChannelBadges(ch)).toEqual(['HD', 'Catch-up'])
      expect(deriveChannelBadges(makeChannel({ name: 'Community 8K Dolby Atmos' }))).toEqual([])
      expect(deriveChannelBadges(ch, null, { canCatchup: true })).toContain('Catch-up')
    })

    it('strips technical brackets from cleanTitle while preserving HDR and codec metadata', () => {
      const parsed = parseChannelMetadata('UK: BBC One 4K [HLG] [HEVC] 50fps')
      expect(parsed.cleanTitle).toBe('BBC One')
      expect(parsed.resolution).toBe('4K')
      expect(parsed.hdr).toBe('HLG')
      expect(parsed.codec).toBe('HEVC')
      expect(parsed.framerate).toBe('50fps')
    })
  })

  describe('deriveMediaBadges', () => {
    it('returns empty array when no real quality indicators are present', () => {
      expect(deriveMediaBadges({ title: 'The Quiet Archivist' })).toEqual([])
      expect(deriveMediaBadges({ title: 'Classic Film 4K Dolby Atmos HEVC' })).toEqual([])
    })

    it('detects resolution, HDR, codec, audio, and optional subtitle/multi-audio indicators', () => {
      const badges = deriveMediaBadges({
        title: 'Solaris',
        width: 3840,
        height: 2160,
        videoRange: 'PQ',
        videoCodec: 'HEVC',
        audio: ['English (Dolby Atmos)', 'French (5.1)'],
        subtitles: ['English', 'French'],
        includeIndicators: true,
      })
      expect(badges).toEqual(['4K', 'HDR', 'HEVC', 'Object audio', '5.1', 'Multi-Audio', 'Subtitles'])
    })
  })

  describe('deriveAudioBadges & formatBitrate', () => {
    it('does not present title/provider/URL hints as decoded or source format evidence', () => {
      const track = {
        id: 'r1',
        name: 'Radio Paradise FLAC Lossless 320 kbps',
        provider: 'AAC 128k',
        streamUrl: 'https://stream.example/rp.mp3?format=.flac',
        mediaType: 'radio' as const,
      }
      expect(deriveAudioBadges(track)).toEqual(['Live Radio'])
      expect(deriveAudioBadges(track, { mixerSampleRate: 48000 })).toEqual(['Browser mixer: 48 kHz', 'Live Radio'])
      expect(deriveAudioBadges(track, { mixerSampleRate: 44100 })).toEqual(['Browser mixer: 44.1 kHz', 'Live Radio'])
      for (const rate of [NaN, Infinity, -1, 0, 44100.5]) {
        expect(deriveAudioBadges(track, { mixerSampleRate: rate })).toEqual(['Live Radio'])
      }
    })

    it('formats bitrates cleanly', () => {
      expect(formatBitrate(8_400_000)).toBe('8.4 Mbps')
      expect(formatBitrate(640_000)).toBe('640 kbps')
      expect(formatBitrate(0)).toBeNull()
    })
  })
})
