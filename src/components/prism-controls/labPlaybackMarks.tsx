type PlaybackMark = 'play' | 'pause' | 'record'

/** Lab-only optical alignment studies. The labelled native button remains the accessibility owner. */
export function LabPlaybackMark({ mark }: { mark: PlaybackMark }) {
  const isPlay = mark === 'play'
  return (
    <svg className={`kp-lab-playback-mark kp-lab-playback-${mark}`} viewBox="0 0 24 24" width={isPlay ? 20 : 22} height={isPlay ? 20 : 22}
      fill="none" stroke="currentColor" strokeWidth={isPlay ? 1.5 : 1.85}
      strokeLinecap={isPlay ? undefined : 'round'} strokeLinejoin="round"
      style={isPlay ? { inlineSize: 20, blockSize: 20 } : undefined}
      aria-hidden="true" focusable="false">
      {isPlay ? (
        <path d="M18.8906 12.846C18.5371 14.189 16.8667 15.138 13.5257 17.0361C10.296 18.8709 8.6812 19.7884 7.37983 19.4196C6.8418 19.2671 6.35159 18.9776 5.95624 18.5787C5 17.6139 5 15.7426 5 12C5 8.2574 5 6.3861 5.95624 5.42132C6.35159 5.02245 6.8418 4.73288 7.37983 4.58042C8.6812 4.21165 10.296 5.12907 13.5257 6.96393C16.8667 8.86197 18.5371 9.811 18.8906 11.154C19.0365 11.7084 19.0365 12.2916 18.8906 12.846Z" />
      ) : mark === 'pause' ? (
        <path d="M9 6.6v10.8m6-10.8v10.8" />
      ) : (
        <circle cx="12" cy="12" r="6.2" />
      )}
    </svg>
  )
}
