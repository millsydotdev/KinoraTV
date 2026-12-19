type PlaybackMark = 'play' | 'pause' | 'record'

/** Lab-only optical alignment studies. The labelled native button remains the accessibility owner. */
export function LabPlaybackMark({ mark }: { mark: PlaybackMark }) {
  return (
    <svg className={`kp-lab-playback-mark kp-lab-playback-${mark}`} viewBox="0 0 24 24" width="22" height="22"
      fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {mark === 'play' ? (
        <path d="M7.7 6.4c0-.8.9-1.3 1.6-.8l8.8 5.5c.7.4.7 1.4 0 1.8l-8.8 5.5c-.7.5-1.6 0-1.6-.8z" />
      ) : mark === 'pause' ? (
        <path d="M9 6.6v10.8m6-10.8v10.8" />
      ) : (
        <circle cx="12" cy="12" r="6.2" />
      )}
    </svg>
  )
}
