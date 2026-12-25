import { afterEach, describe, expect, it } from 'vitest'
import { UNKNOWN_CATALOGUE_PUBLISHER } from '../data/discoveredResources'
import { registerResourceLookup, resolve } from '../data/refs'
import type { MediaResource, PersonalResourceItem } from '../data/personalLibrary'
import { EDUCATION_LESSON_TAG, educationLessonRef, educationLessonUrl, playableEducationLessons, resolveEducationLesson } from './educationLessons'

const url = 'https://lectures.example.invalid/shapes.m3u8'
const lesson: MediaResource = {
  id: 'custom-res-shapes', name: 'Shapes and symmetry', description: 'A geometry lesson',
  resourceType: 'stream', category: 'education', subcategory: 'Geometry', url, discoveryUrl: url,
  provider: 'Fixture University', dateDiscovered: '2026-12-11', lastVerified: '2026-12-11',
  verificationStatus: 'verified', provides: 'Lesson video', supportedByKinora: true,
  playbackType: 'hls', playbackUrl: url, tags: [EDUCATION_LESSON_TAG],
}
const myLesson = (resource: MediaResource = lesson): PersonalResourceItem & { resource: MediaResource } => ({
  resourceId: resource.id, resource, customResource: resource, addedAt: 0, isFavourite: false,
})
const ref = educationLessonRef(lesson.id)

afterEach(() => registerResourceLookup(null))

describe('Education lessons', () => {
  it('only arms an explicit enabled personal lesson with the exact verified address', () => {
    expect(playableEducationLessons([myLesson()])).toEqual([lesson])
    expect(resolveEducationLesson(ref, [myLesson()], false)).toMatchObject({
      title: lesson.name, meta: 'Lesson video · Fixture University · Geometry', streamUrl: url,
      item: { runtime: 0, year: 0, audio: [], subtitles: [] },
    })
    expect(resolveEducationLesson(ref, [{ ...myLesson(), enabled: false }], false)).toBeUndefined()
    expect(resolveEducationLesson(ref, [], false)).toBeUndefined()
    expect(resolveEducationLesson(ref, [{ ...myLesson(), customResource: undefined }], false)).toBeUndefined()
    expect(resolveEducationLesson(ref, [myLesson({ ...lesson, url: 'https://lectures.example.invalid/replaced.m3u8' })], false)).toBeUndefined()
    expect(resolveEducationLesson(ref, [myLesson()], true)).toBeUndefined()
  })

  it('uses an explicit unavailable credit in lesson metadata without changing the saved source', () => {
    const source = {...lesson,provider:''}
    const before = JSON.stringify(source)
    expect(resolveEducationLesson(ref,[myLesson(source)],false)).toMatchObject({
      title:lesson.name,meta:`Lesson video · ${UNKNOWN_CATALOGUE_PUBLISHER} · Geometry`,streamUrl:url,
      item:{tagline:UNKNOWN_CATALOGUE_PUBLISHER},
    })
    expect(JSON.stringify(source)).toBe(before)
    expect(resolveEducationLesson(ref,[myLesson()],false)?.item).toMatchObject({tagline:lesson.provider})
  })

  it('does not play a source-only bookmark even if its URL looks like a playlist', () => {
    const bookmark: MediaResource = { ...lesson, tags: [], resourceType: 'web', playbackType: 'web', playbackUrl: undefined }
    registerResourceLookup((id) => id === bookmark.id ? bookmark : undefined)
    expect(resolve(`res:${bookmark.id}`)).toBeUndefined()
    expect(resolveEducationLesson(ref, [myLesson(bookmark)], false)).toBeUndefined()
  })

  it('rejects credentials, fragments and non-web schemes without changing native validation', () => {
    expect(educationLessonUrl(url)).toBe(url)
    expect(educationLessonUrl('https://user:pass@host.invalid/live.m3u8')).toBeNull()
    expect(educationLessonUrl('https://host.invalid/live.m3u8#fragment')).toBeNull()
    expect(educationLessonUrl('file:///tmp/live.m3u8')).toBeNull()
  })
})
