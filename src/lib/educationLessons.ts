import { cataloguePublisherLabel } from '../data/cataloguePublisher'
import type { MediaResource, PersonalResourceItem } from '../data/personalLibrary'
import type { Resolved } from '../data/refs'

export const EDUCATION_LESSON_TAG = 'kinora-education-hls-lesson'
export const EDUCATION_LESSON_REF = 'education-lesson:'

export function educationLessonUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim())
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && !url.hash
      ? url.href
      : null
  } catch {
    return null
  }
}

export function isEducationLesson(resource: MediaResource): boolean {
  return resource.category === 'education' && resource.tags.includes(EDUCATION_LESSON_TAG)
}

type SavedResource = PersonalResourceItem & { resource: MediaResource }

export function playableEducationLessons(sources: readonly SavedResource[]): MediaResource[] {
  return sources.flatMap(({ resource, resourceId, customResource, enabled }) => (
    enabled !== false && resourceId === resource.id && customResource?.id === resource.id
      && isEducationLesson(resource)
      && resource.resourceType === 'stream' && resource.playbackType === 'hls'
      && Boolean(educationLessonUrl(resource.playbackUrl ?? ''))
      && educationLessonUrl(resource.url) === educationLessonUrl(resource.playbackUrl ?? '')
        ? [resource]
        : []
  ))
}

export function educationLessonRef(id: string): string {
  return EDUCATION_LESSON_REF + id
}

export function resolveEducationLesson(ref: string, sources: readonly SavedResource[], kids: boolean): Resolved | undefined {
  if (kids || !ref.startsWith(EDUCATION_LESSON_REF)) return undefined
  const id = ref.slice(EDUCATION_LESSON_REF.length)
  const resource = playableEducationLessons(sources).find((lesson) => lesson.id === id)
  const streamUrl = resource && educationLessonUrl(resource.playbackUrl ?? '')
  if (!resource || !streamUrl) return undefined
  const meta = ['Lesson video', cataloguePublisherLabel(resource), resource.subcategory].filter(Boolean).join(' · ')
  return {
    kind: 'movie',
    ref,
    title: resource.name,
    meta,
    art: resource.artworkUrl ?? '',
    focus: 50,
    href: '/education',
    play: `/watch/${encodeURIComponent(ref)}`,
    streamUrl,
    item: {
      kind: 'movie', id, title: resource.name, year: 0, runtime: 0, genres: [],
      tagline: cataloguePublisherLabel(resource), synopsis: resource.description, art: resource.artworkUrl ?? '',
      focus: 50, added: resource.dateDiscovered, audio: [], subtitles: [],
    },
  }
}
