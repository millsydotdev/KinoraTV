import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { addDays, startOfDay } from '../data/channels'
import { missingEpgSlot, presentOwnedEpgWindow } from '../lib/epgWidgetPresentation'
import type { GuideWindowReadiness } from '../state/guideScope'
import type { Channel, Programme } from '../data/types'
import { HOME_SIDE_HUB_EPG_WIDGET, type HomeHubScheduleSize } from '../lib/contentWidgetRegistry'
import { clock } from '../lib/time'
import { Icon } from './Icon'
import { ChannelMark } from './ui'

type ScheduleProps = {
  size?: HomeHubScheduleSize
  channels: Channel[]
  now: number
  programmeAt: (channel: Channel, at: number) => Programme | undefined
  nextProgramme: (channel: Channel, at: number) => Programme | undefined
  guideWindowReadiness: (day: number, channel: Channel) => GuideWindowReadiness
  timeFormat: '12h' | '24h'
}

export function HomeHubChannelSchedule({ enabled, ...props }: ScheduleProps & { enabled: boolean }) {
  return enabled ? <ScheduleBody {...props} /> : null
}

function ScheduleBody({ size = 'standard', channels, now, programmeAt, nextProgramme, guideWindowReadiness, timeFormat }: ScheduleProps) {
  const [channelsTab, setChannelsTab] = useState<'now' | 'next'>('now')

  const scheduleId = useId()
  const scheduleTabRefs = useRef<Record<'now' | 'next', HTMLButtonElement | null>>({ now: null, next: null })

  const moveScheduleTab = (event: ReactKeyboardEvent<HTMLButtonElement>, current: 'now' | 'next') => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    event.stopPropagation()
    const target = event.key === 'Home' ? 'now' : event.key === 'End' ? 'next' : current === 'now' ? 'next' : 'now'
    setChannelsTab(target)
    scheduleTabRefs.current[target]?.focus()
  }

  if (channels.length === 0) return null
  const day = startOfDay(now)
  const nextDay = addDays(day, 1)

  return (
    <section className="home-channels-box" aria-label={HOME_SIDE_HUB_EPG_WIDGET.title} data-widget-size={size}>
      <div className="home-channels-subtabs" role="tablist" aria-label={HOME_SIDE_HUB_EPG_WIDGET.tabsLabel}>
        {(['now', 'next'] as const).map(key => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`${scheduleId}-${key}`}
            aria-controls={`${scheduleId}-panel`}
            tabIndex={channelsTab === key ? 0 : -1}
            ref={el => { scheduleTabRefs.current[key] = el }}
            className={`home-channels-tab-btn${channelsTab === key ? ' is-active' : ''}`}
            onClick={() => setChannelsTab(key)}
            onKeyDown={event => moveScheduleTab(event, key)}
            aria-selected={channelsTab === key}
          >
            {key === 'now' ? 'On Now' : 'Next'}
          </button>
        ))}
      </div>
      <div className="home-channels-list" id={`${scheduleId}-panel`} role="tabpanel" aria-labelledby={`${scheduleId}-${channelsTab}`}>
        {channels.slice(0, HOME_SIDE_HUB_EPG_WIDGET.sizes[size].rows).map((c) => {
          const todayState = guideWindowReadiness(day, c)
          const listing = presentOwnedEpgWindow({
            at: now, nextDay, todayState, tomorrowState: guideWindowReadiness(nextDay, c),
            currentCandidate: channelsTab === 'now' ? programmeAt(c, now) : undefined,
            nextCandidate: channelsTab === 'next' && todayState === 'ready' ? nextProgramme(c, now) : undefined,
          })
          const prog = channelsTab === 'now' ? listing.current : listing.next
          const lastKnown = channelsTab === 'now' ? listing.lastKnownCurrent : undefined
          const missing = missingEpgSlot(channelsTab === 'now' ? listing.todayState : listing.nextState, channelsTab)
          const detail = prog ? `${c.name} · ${clock(prog.start, timeFormat)} – ${clock(prog.stop, timeFormat)}`
            : lastKnown ? `Last known programme · ${missing}` : missing
          const scheduleTarget = new URLSearchParams({ focusChannel: c.id })
          if (prog) {
            scheduleTarget.set('programme', prog.id)
            scheduleTarget.set('guideDay', startOfDay(prog.start) === nextDay ? '1' : '0')
          }
          return (
            <Link key={c.id} to={`/live?${scheduleTarget}`} className="home-quick-channel-row">
              <ChannelMark channel={c} size={30} />
              <div className="home-quick-ch-info">
                <span className="home-quick-ch-title">{prog?.title ?? lastKnown?.title ?? c.name}</span>
                <span className="home-quick-ch-time">{detail}</span>
              </div>
              <Icon name="chevronRight" size={14} className="home-quick-channel-chevron" />
            </Link>
          )
        })}
      </div>
    </section>
  )
}
