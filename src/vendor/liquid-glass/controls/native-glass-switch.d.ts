import type { ReactElement } from 'react'

export function NativeGlassSwitch(props: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  optical: boolean
  disabled?: boolean
}): ReactElement
