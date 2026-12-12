/**
 * Viewing Habits and Analytics Dashboard Tab for Kinora Library.
 * Displays saved viewing activity, resume positions, format breakdowns,
 * and top genres. Strictly adheres to project typography standards: zero em-dashes.
 */

import { useMemo } from 'react'
import { useStore } from '../state/store'
import { useLocalMedia } from '../state/localMedia'
import { calculateViewingAnalytics, type RefMetadataResolver } from '../lib/analytics'
import { mediaServerManager } from '../lib/mediaServer'
import { findStalkerVodItem } from '../lib/stalker'
import { Icon } from '../components/Icon'
import { relative, useNow } from '../lib/time'
import './ViewingHabitsTab.css'

export function ViewingHabitsTab() {
  const store = useStore()
  const localMedia = useLocalMedia()
  const now = useNow()

  const resolver = useMemo<RefMetadataResolver>(() => {
    const channelMap = new Map(store.channels.map((c) => [c.id, c]))
    const xtMovieMap = new Map((store.xtreamCatalogue?.movies ?? []).map((m) => [`xt:${m.sourceId}:${m.id}`, m]))
    const xtSeriesMap = new Map((store.xtreamCatalogue?.series ?? []).map((s) => [`xt:${s.sourceId}:${s.id}`, s]))
    const enabledXtreamIds = new Set(store.xtreamSources.filter((source) => source.enabled !== false).map((source) => source.id))
    const localMovieMap = new Map((localMedia.catalogue?.movies ?? []).map((m) => [m.id, m]))
    const localSeriesMap = new Map((localMedia.catalogue?.series ?? []).map((s) => [s.id, s]))
    const localEpMap = new Map<string, { title: string; seriesTitle: string }>()
    for (const ser of localMedia.catalogue?.series ?? []) {
      for (const season of ser.seasons) {
        for (const ep of season.episodes) {
          localEpMap.set(ep.id, { title: ep.title || `Episode ${ep.episodeNumber}`, seriesTitle: ser.title })
        }
      }
    }
    return (ref) => {
      if (ref.startsWith('channel:')) {
        const ch = channelMap.get(ref.slice('channel:'.length))
        if (ch) {
          return {
            title: ch.name,
            genres: ch.categories && ch.categories.length > 0 ? ch.categories : ch.group ? [ch.group] : ['Live TV'],
            format: 'Live TV',
          }
        }
      }
      if (ref.startsWith('movie:xt:')) {
        const m = xtMovieMap.get(ref.slice('movie:'.length))
        if (m) return { title: m.name, genres: ['On-Demand'], format: 'Movies' }
      }
      if (ref.startsWith('series:xt:')) {
        const s = xtSeriesMap.get(ref.slice('series:'.length))
        if (s) return { title: s.name, genres: ['Series'], format: 'Series' }
      }
      if (ref.startsWith('episode:xt:')) {
        // The same bare episode ID can legitimately belong to more than one source.
        // Use only the existing visible series catalogue and exact, already cached episode.
        const stored = /^episode:xt:([^:/]+):([^/]+)\/([^/]+)$/.exec(ref)
        const sourceId = stored?.[1]
        const seriesId = stored?.[2]
        const episodeId = stored?.[3]
        if (sourceId && seriesId && episodeId && enabledXtreamIds.has(sourceId)) {
          const show = xtSeriesMap.get('xt:' + sourceId + ':' + seriesId)
          const episode = show ? store.findXtreamEpisode(sourceId, seriesId, episodeId) : undefined
          if (show && episode?.title.trim()) {
            return { title: show.name + ': ' + episode.title, genres: ['Series'], format: 'Series' }
          }
        }
        return undefined
      }
      if (ref.startsWith('movie:stalker:')) {
        const vod = findStalkerVodItem(ref.slice('movie:stalker:'.length))
        if (vod) return { title: vod.name, genres: ['On-Demand'], format: 'Movies' }
      }
      if (ref.startsWith('movie:ms:') || ref.startsWith('series:ms:')) {
        const rest = ref.replace(/^(movie|series):ms:/, '')
        const sep = rest.indexOf(':')
        if (sep > 0) {
          const serverId = rest.slice(0, sep)
          const itemId = rest.slice(sep + 1)
          const item = mediaServerManager.getCachedItems(serverId).find((i) => i.id === itemId)
          if (item) {
            return {
              title: item.title,
              genres: [item.kind === 'series' ? 'Series' : 'Movies'],
              format: item.kind === 'series' ? 'Series' : 'Movies',
            }
          }
        }
      }
      if (ref.startsWith('local-movie:')) {
        const lm = localMovieMap.get(ref.slice('local-movie:'.length))
        if (lm) return { title: lm.title, genres: ['Local Media'], format: 'Local Media' }
      }
      if (ref.startsWith('local-episode:')) {
        const le = localEpMap.get(ref.slice('local-episode:'.length))
        if (le) return { title: `${le.seriesTitle}: ${le.title}`, genres: ['Local Media'], format: 'Local Media' }
      }
      if (ref.startsWith('local-series:')) {
        const ls = localSeriesMap.get(ref.slice('local-series:'.length))
        if (ls) return { title: ls.title, genres: ['Local Media'], format: 'Local Media' }
      }
      return undefined
    }
  }, [store.channels, store.xtreamCatalogue, store.xtreamSources, store.findXtreamEpisode, localMedia.catalogue])

  const report = useMemo(
    () => calculateViewingAnalytics(store.library, Math.max(now, Date.now()), resolver),
    [store.library, now, resolver],
  )

  const maxDailyRecords = useMemo(() => {
    const vals = report.last7DaysDaily.map((d) => d.records)
    return Math.max(1, ...vals)
  }, [report.last7DaysDaily])

  return (
    <div className="viewing-habits-container" data-testid="viewing-habits-dashboard">
      <div className="vh-header-card">
        <h2 className="vh-header-title">Viewing Habits & Analytics</h2>
        <p className="vh-header-desc">
          Based on the activity and resume points saved on this device. A resume point is a position in a title, not time watched.
        </p>
      </div>

      {/* Top Level Summary Metric Cards */}
      <div className="vh-stats-grid">
        <div className="vh-stat-card">
          <span className="vh-stat-label">Saved Resume Positions</span>
          <span className="vh-stat-value">{report.savedResumeFormatted}</span>
          <span className="vh-stat-sub">{report.inProgressCount} {report.inProgressCount === 1 ? 'title with a resume point' : 'titles with resume points'}</span>
        </div>

        <div className="vh-stat-card">
          <span className="vh-stat-label">7-Day Activity Average</span>
          <span className="vh-stat-value">{report.averageDailyRecordsLast7Days}</span>
          <span className="vh-stat-sub">Title records per calendar day</span>
        </div>

        <div className="vh-stat-card">
          <span className="vh-stat-label">Active Streak</span>
          <span className="vh-stat-value">{report.activeStreakDays} {report.activeStreakDays === 1 ? 'day' : 'days'}</span>
          <span className="vh-stat-sub">Consecutive days with saved activity</span>
        </div>

        <div className="vh-stat-card">
          <span className="vh-stat-label">Most Active Hour</span>
          <span className="vh-stat-value" style={{ fontSize: '1.15rem' }}>{report.peakActivityHourFormatted ?? 'No activity'}</span>
          <span className="vh-stat-sub">Based on saved activity timestamps</span>
        </div>

        <div className="vh-stat-card">
          <span className="vh-stat-label">Watch Time &amp; Data</span>
          <span className="vh-stat-value">Not measured</span>
          <span className="vh-stat-sub">Kinora does not track elapsed playback or network usage</span>
        </div>

        <div className="vh-stat-card">
          <span className="vh-stat-label">Titles Marked Watched</span>
          <span className="vh-stat-value">{report.completedCount}</span>
          <span className="vh-stat-sub">Includes titles you marked manually</span>
        </div>
      </div>

      {/* Charts Row */}
      <div className="vh-charts-row">
        {/* Weekly Activity Bar Chart */}
        <div className="vh-panel">
          <h3 className="vh-panel-heading">
            <Icon name="history" size={16} />
            Weekly Activity (Last 7 Days)
          </h3>

          {report.last7DaysDaily.every((item) => item.records === 0) && (
            <p className="faint vh-chart-empty">No activity recorded in the last seven days.</p>
          )}
          <ul className="vh-bar-chart" role="list" aria-label="7-day recorded activity chart">
            {report.last7DaysDaily.map((item) => {
              const heightPct = Math.round((item.records / maxDailyRecords) * 100)
              const description = `${item.dayLabel} (${item.date}): ${item.records} ${item.records === 1 ? 'title record' : 'title records'}`
              return (
                <li key={item.date} className="vh-bar-col">
                  <span className="sr-only">{description}</span>
                  <span className="vh-bar-val" aria-hidden="true">{item.records}</span>
                  <div className="vh-bar-fill-wrap" aria-hidden="true" title={description}>
                    {item.records > 0 && (
                      <div className="vh-bar-fill" style={{ height: `${heightPct}%` }} />
                    )}
                  </div>
                  <span className="vh-bar-label" aria-hidden="true">{item.dayLabel}</span>
                </li>
              )
            })}
          </ul>
        </div>

        {/* Format Distribution */}
        <div className="vh-panel">
          <h3 className="vh-panel-heading">
            <Icon name="grid" size={16} />
            Format Breakdown
          </h3>

          {report.formatBreakdown.length === 0 && <p className="faint">No saved activity to group by format.</p>}
          <div className="vh-format-list">
            {report.formatBreakdown.map((item) => (
              <div key={item.format} className="vh-format-row">
                <div className="vh-format-meta">
                  <span className="vh-format-name">{item.format}</span>
                  <span className="vh-format-time">
                    {item.count} {item.count === 1 ? 'title' : 'titles'} ({item.percentage}%)
                  </span>
                </div>
                <div className="vh-format-track">
                  <div
                    className="vh-format-progress"
                    style={{ width: `${Math.min(100, item.percentage)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Row: Top Genres & Top Watched Items */}
      <div className="vh-charts-row">
        {/* Top Genres */}
        <div className="vh-panel">
          <h3 className="vh-panel-heading">
            <Icon name="star" size={16} />
            Genres in Saved Activity
          </h3>

          {report.topGenres.length === 0 ? (
            <p style={{ fontSize: '0.875rem', opacity: 0.6, margin: 0 }}>
              No genre activity recorded yet. Start watching movies or series to view genre trends.
            </p>
          ) : (
            <div className="vh-genres-wrap">
              {report.topGenres.map((g) => (
                <div key={g.genre} className="vh-genre-chip">
                  <span>{g.genre}</span>
                  <span className="vh-genre-pct">{g.percentage}%</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recently active titles */}
        <div className="vh-panel">
          <h3 className="vh-panel-heading">
            <Icon name="film" size={16} />
            Recently Active Titles
          </h3>

          {report.topItems.length === 0 ? (
            <p style={{ fontSize: '0.875rem', opacity: 0.6, margin: 0 }}>
              No titles with saved activity yet.
            </p>
          ) : (
            <div className="vh-top-items-list">
              {report.topItems.map((item, idx) => (
                <div key={item.ref} className="vh-top-item">
                  <span className="vh-top-item-rank">#{idx + 1}</span>
                  <div className="vh-top-item-info">
                    <span className="vh-top-item-title">{item.title}</span>
                    <span className="vh-top-item-cat">{item.format}</span>
                  </div>
                  <span className="vh-top-item-time">{relative(item.lastActiveAt, now)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
