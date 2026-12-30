import { useState, type ReactNode } from 'react'
import { PrismSettingSwitch, type SettingSwitchLensState } from './PrismSettingSwitch'

/** Pinned Liquid Glass basic Switch content for the development comparison Lab. */
export function LabStockSwitchFixture({ renderLens }: {
  renderLens?: (state: SettingSwitchLensState) => ReactNode
}) {
  const [checked, setChecked] = useState(true)
  return <div className="kp-lab-stage kp-lab-stock-switch" data-sample="stock-setting-switch">
    <PrismSettingSwitch label="Notifications" description="Banners and sounds" checked={checked}
      onCheckedChange={setChecked} size="md" renderLens={renderLens} />
  </div>
}
