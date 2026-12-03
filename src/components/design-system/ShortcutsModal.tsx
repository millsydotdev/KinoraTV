import { Dialog } from '../Dialog'
import './ShortcutsModal.css'

interface ShortcutRow {
  key: string
  action: string
}

interface ShortcutSection {
  title: string
  items: ShortcutRow[]
}

const sections: ShortcutSection[] = [
  {
    title: 'Global Navigation',
    items: [
      { key: 'Ctrl + K / Cmd + K', action: 'Open Command Palette' },
      { key: '/', action: 'Focus Global Search' },
      { key: '?', action: 'Open Keyboard & Remote Shortcuts' },
      { key: 'Esc / Backspace', action: 'Close dialog, sheet, or go back' },
      { key: '1 to 8', action: 'Jump directly to sidebar screens' },
    ],
  },
  {
    title: 'Live TV & Guide',
    items: [
      { key: '0 - 9', action: 'Direct channel keypad tuning' },
      { key: 'Z', action: 'Cycle timeline zoom (2h, 3h, 4h)' },
      { key: 'N', action: 'Jump timeline to current time' },
      { key: 'P / Last', action: 'Switch to previous channel' },
      { key: 'Arrow Keys / D-Pad', action: 'Navigate channels and timeline' },
      { key: 'Enter / OK', action: 'Open selected programme or channel' },
    ],
  },
  {
    title: 'Media Playback',
    items: [
      { key: 'Space / Play-Pause', action: 'Play / Pause' },
      { key: 'F', action: 'Toggle Fullscreen' },
      { key: 'M / Mute', action: 'Mute / Unmute audio' },
      { key: 'C / Captions', action: 'Toggle Subtitles' },
      { key: 'Left / Right / RW / FF', action: 'Seek backward / forward 10s' },
      { key: 'A', action: 'Cycle display aspect ratio' },
      { key: 'I / Info', action: 'Now & Next bar or diagnostics' },
      { key: 'Shift + D', action: 'Toggle real-time stream telemetry' },
      { key: 'Shift + C / L / Menu', action: 'Toggle in-player quick channel drawer' },
    ],
  },
  {
    title: 'Firestick, Android TV & PC Remotes',
    items: [
      { key: 'D-Pad + OK', action: 'Navigate menus, rails, and guide' },
      { key: 'Back / BrowserBack', action: 'Close overlay or return to previous screen' },
      { key: 'Menu / ContextMenu', action: 'Quick channel drawer (player) or Command Palette' },
      { key: 'Rewind / Fast Forward', action: 'Seek -10s / +10s or skip track' },
      { key: 'Channel Up / Down', action: 'Zap live channels' },
      { key: 'Red / Green / Yellow / Blue (F1-F4)', action: 'Library, Live TV, Search, Sources' },
    ],
  },
  {
    title: 'Game Controllers (Xbox, PS4 / PS5, Switch)',
    items: [
      { key: 'D-Pad / Left Stick', action: 'Navigate UI, rails, and seek/volume in player' },
      { key: 'A / Cross', action: 'Select / OK (or toggle play in player)' },
      { key: 'B / Circle', action: 'Back / close overlay / exit player' },
      { key: 'X / Square', action: 'Open Live TV Guide or in-player EPG' },
      { key: 'Y / Triangle', action: 'Recall previous live channel' },
      { key: 'LB-RB / L1-R1', action: 'Channel Down / Channel Up' },
      { key: 'LT-RT / L2-R2', action: 'Seek -10s / +10s' },
      { key: 'Menu / Options (+)', action: 'Play / Pause' },
      { key: 'View / Share (-)', action: 'Open Search & Command Palette' },
      { key: 'Right Stick', action: 'Volume Up/Down & Seek Left/Right' },
      { key: 'LS / L3 and RS / R3', action: 'Mute audio and Info / Now & Next' },
    ],
  },
]

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Controls & Shortcuts">
      <div className="ds-shortcuts-container">
        {sections.map((sec) => (
          <section key={sec.title} className="ds-shortcuts-section">
            <h3 className="ds-shortcuts-sec-title">{sec.title}</h3>
            <div className="ds-shortcuts-grid">
              {sec.items.map((item) => (
                <div key={item.key} className="ds-shortcuts-row">
                  <span className="ds-shortcuts-action">{item.action}</span>
                  <kbd className="ds-shortcuts-kbd">{item.key}</kbd>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Dialog>
  )
}
