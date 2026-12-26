type PlaybackMark = 'play' | 'pause' | 'record'

/** Lab-only optical alignment studies. The labelled native button remains the accessibility owner. */
export function LabPlaybackMark({ mark }: { mark: PlaybackMark }) {
  return (
    <svg className={`kp-lab-playback-mark kp-lab-playback-${mark}`} viewBox="0 0 24 24" width="22" height="22"
      fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {mark === 'play' ? (
        <path d="M7.2 6.9Q7.2 5.2 8.8 6.1L17.8 11Q19.5 12 17.8 13L8.8 17.9Q7.2 18.8 7.2 17.1Z" />
      ) : mark === 'pause' ? (
        <path d="M9 6.6v10.8m6-10.8v10.8" />
      ) : (
        <circle cx="12" cy="12" r="6.2" />
      )}
    </svg>
  )
}
