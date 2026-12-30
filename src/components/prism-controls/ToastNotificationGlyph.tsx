import type { SVGProps } from 'react'

/** Notification01Icon from Hugeicons Core Free Icons 4.4.0. Exact path data
 * was read from the lock-verified package; renderer defaults are mirrored
 * here without adding a runtime dependency. */
export const toastNotificationPaths = [
  'M15.5 18C15.5 19.933 13.933 21.5 12 21.5C10.067 21.5 8.5 19.933 8.5 18',
  'M19.2311 18H4.76887C3.79195 18 3 17.208 3 16.2311C3 15.762 3.18636 15.3121 3.51809 14.9803L4.12132 14.3771C4.68393 13.8145 5 13.0514 5 12.2558V9.5C5 5.63401 8.13401 2.5 12 2.5C15.866 2.5 19 5.634 19 9.5V12.2558C19 13.0514 19.3161 13.8145 19.8787 14.3771L20.4819 14.9803C20.8136 15.3121 21 15.762 21 16.2311C21 17.208 20.208 18 19.2311 18Z',
] as const

export function ToastNotificationGlyph({ size = 18, ...props }: { size?: number } & SVGProps<SVGSVGElement>) {
  return <svg {...props} viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true" focusable="false" data-stock-icon="Notification01Icon">
    {toastNotificationPaths.map((d, index) => <path key={index} d={d} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />)}
  </svg>
}
