import { cataloguePublisherLabel } from '../data/cataloguePublisher'
import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { Icon } from '../components/Icon'
import { educationLessonRef, playableEducationLessons } from '../lib/educationLessons'
import { useStore } from '../state/store'
import './EducationScreen.css'

export function EducationScreen() {
  const { mediaLibrary, isKidsMode } = useStore()
  const lessonsHeading = useId()
  const [lessonQuery, setLessonQuery] = useState('')
  const ownedLessons = isKidsMode ? [] : playableEducationLessons(mediaLibrary.mySources)
  const needle = lessonQuery.trim().toLocaleLowerCase()
  const lessonGroups = new Map<string, ReturnType<typeof playableEducationLessons>>()
  {
    for (const lesson of ownedLessons) {
      if (needle && ![lesson.name, lesson.subcategory, lesson.provider].some((value) => value.toLocaleLowerCase().includes(needle))) continue
      const topic = lesson.subcategory.trim() || 'Other lessons'
      const group = lessonGroups.get(topic) ?? []
      group.push(lesson)
      lessonGroups.set(topic, group)
    }
  }

  const customHero = (
    <>
      <div className="media-hero-banner edu-hero">
        <div className="media-hero-content">
          <span className="media-hero-kicker">KINORA EDUCATION</span>
          <h2 className="media-hero-title">Education</h2>
          <p className="media-hero-subtitle">
            Watch lessons from sources you’ve added, or find open courseware and university resources below.
          </p>
        </div>
      </div>

      <section className="education-lessons" aria-labelledby={lessonsHeading}>
        <header className="education-lessons__header">
          <div>
            <h2 id={lessonsHeading}>My lessons</h2>
            <p>{isKidsMode ? 'User-added lesson videos are not available on this profile.' : 'Videos from your enabled sources, grouped by topic.'}</p>
          </div>
          {!isKidsMode && <Link to="/sources/add?kind=custom&lesson=1" className="btn btn-secondary"><Icon name="plus" size={16} /> Add lesson</Link>}
        </header>

        {ownedLessons.length > 0 && (
          <label className="field">
            <span>Find a lesson</span>
            <input type="search" className="input" value={lessonQuery} onChange={(event) => setLessonQuery(event.target.value)} />
          </label>
        )}
        {[...lessonGroups].sort(([a], [b]) => a.localeCompare(b)).map(([topic, lessons]) => (
          <div className="education-lessons__topic" key={topic}>
            <h3>{topic}</h3>
            <ul>
              {lessons.map((lesson) => (
                <li key={lesson.id}>
                  <article className="education-lessons__card">
                    <div>
                      <h4>{lesson.name}</h4>
                      <p className="education-lessons__provider">{cataloguePublisherLabel(lesson)}</p>
                      {lesson.description && <p>{lesson.description}</p>}
                    </div>
                    <Link to={`/watch/${encodeURIComponent(educationLessonRef(lesson.id))}`} className="btn btn-secondary" aria-label={`Watch ${lesson.name}`}><Icon name="play" size={16} /> Watch</Link>
                  </article>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!isKidsMode && ownedLessons.length === 0 && <p className="education-lessons__empty">No lesson videos yet. Add an HLS playlist you have permission to watch, or browse discovery resources below.</p>}
        {ownedLessons.length > 0 && lessonGroups.size === 0 && <p className="education-lessons__empty" role="status">No saved lessons match this search.</p>}
      </section>
    </>
  )

  return <MediaCategoryPage categoryId="education" customBannerHero={customHero} featuredIds={['res-edu-mit-ocw', 'res-edu-khan-academy', 'res-edu-yale-open-courses']} />
}
