import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { preserveMaterialRoleMetadata } from './material-role-register.mjs'

const root = process.cwd()
const sourceRoot = path.join(root, 'src')
const output = path.join(root, 'docs/design/spatial-glass-programme/MATERIAL-SURFACE-INVENTORY.json')
const roleOutput = path.join(root, 'docs/design/spatial-glass-programme/MATERIAL-ROLE-REGISTER.json')
const properties = /(?:^|[;{])\s*(background(?:-color|-image)?|opacity|filter|backdrop-filter|-webkit-backdrop-filter|border(?:-(?:top|right|bottom|left))?(?:-color|-width)?|box-shadow|outline|mix-blend-mode|isolation|transition)\s*:\s*([^;}]+)/gi
const excluded = /(?:^|[./])(?:[^/]*\.(?:test|spec)\.[jt]sx?|__tests__|node_modules)(?:$|[./])/i
const declarations = []

async function filesUnder(directory) {
  const found = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) found.push(...await filesUnder(full))
    else if (/\.(?:css|tsx)$/.test(entry.name) && !excluded.test(full)) found.push(full)
  }
  return found
}

function category(selector, property, value) {
  const context = `${selector} ${value}`.toLowerCase()
  if (property === 'opacity' && /transition|keyframes|fade|flash|shutter|animation/.test(context)) return 'animation-opacity'
  if (/art|poster|hero|video-shade|scrim|cue|subtitle/.test(context)) return 'media-scrim-or-artwork'
  if (/live|record|delay|warn|error|success|status|badge|pill/.test(context)) return 'status-or-precision'
  if (/disabled|loading|progress|meter/.test(context)) return 'component-state'
  if (/backdrop-filter|box-shadow|dialog|popover|menu|drawer|sidebar|header|panel|card|surface|dock|hub|toast|modal|tooltip|notification/.test(context)) return 'material-surface'
  return 'appearance-review'
}

function surfaceId(source, selector) {
  const value = `${source} ${selector}`.toLowerCase()
  const matches = [
    ['BroadcastHub', 'broadcastHub'], ['MediaContextMenu', 'contextMenu'], ['AudioNowPlayingModal', 'audioExpanded'], ['AudioPlayerBar', 'audioBar'], ['Sidebar', 'sidebar'],
    ['PageHeader', 'header'], ['QuickChannelDrawer', 'channelDrawer'], ['PlayerRecoveryStage', 'recovery'], ['PlayerControlHub', 'playerHub'],
    ['PersistentPlayerDock', 'videoDock'], ['Notifications', 'notification'], ['BackgroundTaskCenter', 'task'], ['VoiceSearchButton', 'microphone'],
    ['CommandPalette', 'command'], ['DropdownSelect', 'menu'], ['Tooltip', 'popover'], ['Tiles', 'mediaCard'], ['Home', 'homeControls'],
    ['Card.tsx', 'content'], ['Player.css', 'playbackControls'],
    ['Live', 'guideInfo'], ['Settings', 'settings'], ['search', 'search'], ['Dialog', 'dialog'],
  ].find(([needle]) => value.includes(needle.toLowerCase()))
  return matches?.[1] ?? null
}

function addRecord(relative, source, selector, property, value, offset, ordinal, kind) {
  const consumer = selector.replace(/\/\*[\s\S]*?\*\//g, '').trim()
  const line = 1 + source.slice(0, offset).split('\n').length - 1
  const id = createHash('sha256').update(`${kind}|${relative}|${consumer}|${property}|${ordinal}`).digest('hex').slice(0, 16)
  const categoryName = category(consumer, property, value)
  const channelNumber = relative.endsWith('BroadcastHub.css') && consumer.includes('.bh-logo-num') && property === 'background'
  declarations.push({
    id, source: relative, line, consumer, property, value: value.trim(), category: channelNumber ? 'status-or-precision' : categoryName,
    surfaceId: channelNumber ? 'broadcastHub' : surfaceId(relative, consumer), role: channelNumber ? 'Broadcast Hub channel-number precision badge' : categoryName === 'material-surface' ? 'surface-specific material' : null,
    fallback: channelNumber ? 'Inherits opaque cinema-theme tint; 94% alpha minimum preserves digit contrast.' : /var\([^,)]+,/.test(value) ? 'CSS fallback declared' : 'inherited or static value',
    customization: channelNumber ? 'inherits Broadcast Hub values; alpha stays at or above 94%' : categoryName === 'material-surface' && /material-surface|material-blur|glass-/.test(value) ? 'shared-token' : 'not-yet-migrated',
    review: channelNumber ? 'reviewed-precision-exception' : categoryName === 'material-surface' ? 'needs-context-review' : 'classified-by-context-candidate',
  })
}

for (const file of await filesUnder(sourceRoot)) {
  const relative = path.relative(root, file).split(path.sep).join('/')
  const text = await readFile(file, 'utf8')
  if (file.endsWith('.css')) {
    const block = /([^{}]+)\{([^{}]*)\}/g
    let match
    while ((match = block.exec(text))) {
      const selector = match[1].trim()
      const body = match[2]
      let declaration
      let ordinal = 0
      properties.lastIndex = 0
      while ((declaration = properties.exec(body))) {
        const property = declaration[1].toLowerCase()
        const value = declaration[2].trim()
        addRecord(relative, text, selector, property, value, match.index + match[0].indexOf(body) + declaration.index, ordinal++, 'css')
      }
    }
  } else {
    const style = /style=\{\{([\s\S]*?)\}\}/g
    let match
    while ((match = style.exec(text))) {
      const before = text.slice(Math.max(0, match.index - 420), match.index)
      const tag = [...before.matchAll(/<([A-Za-z][\w.]*)\b[^<>]*$/g)].at(-1)?.[1] ?? 'unknown JSX element'
      const object = match[1]
      let declaration
      let ordinal = 0
      const inlineProperties = /\b(background|backgroundColor|opacity|filter|backdropFilter|WebkitBackdropFilter|border|borderColor|boxShadow|outline|mixBlendMode|isolation|transition)\s*:\s*([^,\n}]+)/g
      while ((declaration = inlineProperties.exec(object))) {
        addRecord(relative, text, `<${tag}> inline style`, declaration[1], declaration[2], match.index + declaration.index, ordinal++, 'tsx')
      }
    }
  }
}

declarations.sort((a, b) => a.source.localeCompare(b.source) || a.line - b.line || a.id.localeCompare(b.id))
if (!declarations.length || declarations.some((entry) => !Number.isInteger(entry.line) || entry.line < 1)) throw new Error('Material inventory must contain declarations with valid source lines.')
const summary = Object.fromEntries([...new Set(declarations.map((entry) => entry.category))].sort().map((name) => [name, declarations.filter((entry) => entry.category === name).length]))
const registry = {
  schemaVersion: 1,
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  note: 'Automated declaration inventory. Context categories are candidates and do not mean each declaration has been individually reviewed.',
  summary: { declarations: declarations.length, byCategory: summary, individuallyReviewed: declarations.filter((entry) => entry.review === 'reviewed-precision-exception').length },
  declarations,
}
await writeFile(output, `${JSON.stringify(registry, null, 2)}\n`)
const source = await readFile(path.join(root, 'src/lib/material.ts'), 'utf8')
const manifest = source.match(/export const MATERIAL_SURFACES = \{([\s\S]*?)\} as const/)
if (!manifest) throw new Error('Could not read the material surface registry from src/lib/material.ts')
const surfaces = [...manifest[1].matchAll(/([A-Za-z][\w]*): \['([^']+)', '([^']+)'\]/g)].map(([, id, role, label]) => ({ id, role, label }))
const consumerMap = {
  sidebar: 'src/components/Sidebar.tsx', sidebarSelection: 'src/components/Sidebar.tsx', header: 'src/components/PageHeader.tsx', search: 'src/components/PageHeader.tsx',
  content: 'src/components/design-system/Card.tsx', mediaCard: 'src/components/Tiles.tsx', homeControls: 'src/screens/Home.tsx',
  guideToolbar: 'src/screens/LiveTV.tsx, src/components/BroadcastHub.tsx', guideInfo: 'src/screens/Player.tsx', channelDrawer: 'src/components/QuickChannelDrawer.tsx, src/components/CategoryDrawer.tsx',
  videoDock: 'src/screens/Player.tsx', playbackControls: 'src/screens/Player.tsx', broadcastHub: 'src/components/BroadcastHub.tsx', miniGuide: 'src/components/BroadcastHub.tsx',
  playerHub: 'src/components/PlayerControlHub.tsx', playerInfo: 'src/screens/Player.tsx', recovery: 'src/components/PlayerRecoveryStage.tsx, src/screens/Player.tsx',
  audioBar: 'src/components/AudioPlayerBar.tsx', audioExpanded: 'src/components/AudioNowPlayingModal.tsx', menu: 'src/screens/Player.tsx, src/components/design-system/DropdownSelect.tsx, src/screens/LiveTV.tsx',
  submenu: 'src/components/design-system/ContextMenu.tsx', contextMenu: 'src/components/MediaContextMenu.tsx', popover: 'src/screens/LiveTV.tsx, src/components/design-system/Tooltip.tsx',
  tourGuidance: 'src/components/GuidedTourHost.tsx',
  dialog: 'src/components/Dialog.tsx, src/components/design-system/Modal.tsx', drawer: 'src/components/Dialog.tsx, src/components/Notifications.tsx',
  notification: 'src/components/Notifications.tsx', task: 'src/components/BackgroundTaskCenter.tsx', settings: 'src/screens/Settings.tsx',
  microphone: 'src/components/VoiceSearchButton.tsx', device: 'src/components/PlayerControlHub.tsx', command: 'src/components/design-system/CommandPalette.tsx',
}
const verifiedSurfaces = new Set(['sidebar', 'header', 'search', 'settings'])
const partialSurfaces = new Set(['mediaCard', 'guideInfo', 'playerInfo', 'audioExpanded', 'tourGuidance'])
const futureSurfaces = new Set(['assistant', 'controlCentre', 'bottomSheet'])
const selectorMap = {
  sidebar: '.sidebar', sidebarSelection: '.sidebar-root-btn.is-active', header: '.header-history-nav[data-material-surface], .header-system-controls[data-material-surface], .page-header.is-overlay[data-material-surface]', search: '.search-pill-form, .header-search-popover',
  content: '.ds-card', mediaCard: '.card-caption', homeControls: '.home-hero-btns', guideToolbar: '.guide-actions, .bh-mini-toolbar',
  guideInfo: '.player-drawer[data-material-surface="guideInfo"]', channelDrawer: '.quick-channel-drawer, .category-drawer-panel', videoDock: '.player-dock',
  playbackControls: '.player-header-capsule, .player-osd-transient-hud', broadcastHub: '.broadcast-hub', miniGuide: '.bh-mini-grid',
  playerHub: '.pch-root', playerInfo: '.player-status', recovery: '.recovery-card, .player-fallback-banner', audioBar: '.audio-player-bar',
  audioExpanded: '.anp-meta', menu: '.menu-pop, .ds-dropdown-menu, .live-popover-menu', submenu: '.ds-context-submenu[data-material-surface="submenu"]', contextMenu: '.media-context-menu',
  popover: '.live-popover, .ds-tooltip', tourGuidance: '.guided-tour-callout', dialog: 'dialog.dialog, .ds-modal-dialog', drawer: 'dialog.sheet, .ds-notif-drawer',
  notification: '.ds-toast, .toast', task: '.ds-task-pop', settings: '.settings-section-card', microphone: '.voice-hud',
  device: '[data-testid="pch-sub-devices"]', command: '.ds-command-dialog',
}
const roleRegister = {
  schemaVersion: 1,
  sourceCommit: registry.sourceCommit,
  roleInheritance: {
    Structural: 'Global material with slightly higher opacity and near-global blur.', Floating: 'Global material with slightly lower opacity and shorter blur.',
    Interactive: 'Global material with higher opacity and reduced blur.', Optical: 'Global material with lower opacity and bounded richer blur.',
    Dense: 'High opacity with no per-item blur.', Modal: 'High opacity with reduced blur.', Cinema: 'Cinematic color context with independently resolved foregrounds.',
    Audio: 'Persistent listening surfaces with restrained blur.', 'Voice and assistant': 'Prepared role only; no unsupported interface is rendered.',
  },
  precisionSubsurfaceExceptions: [{ id: 'KUI-MAT-BROADCAST-CHANNEL-NUMBER', parent: 'broadcastHub', selector: '.bh-logo-num', role: 'high-contrast channel number badge', minimumOpacity: 0.94, reason: 'Small channel digits must remain legible over detailed artwork.' }],
  contextualExceptions: [
    { surface: 'header', selector: '.page-header.is-overlay', reason: 'Overlay headers remain transparent during immersive artwork/video presentation; reduced transparency and Solid tiers still enforce opaque accessibility fills.' },
    { surface: 'menu', selector: '.sidebar-flyout', reason: 'Keep the navigation flyout opaque so a selection underneath it cannot read as a menu choice. It still owns the shared Menu role for the other paint channels.' },
    { surface: 'channelDrawer', selector: '.category-drawer-backdrop', reason: 'Guide Categories uses a separate coverage and dismiss scrim. The visible panel follows Channel drawer paint; the scrim keeps its own bounded optics and OS no-blur rule.' },
  ],
  surfaces: surfaces.map(({ id, role, label }) => ({
    id, stableId: `KUI-MAT-${id.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).toUpperCase()}`,
    role, label, consumer: consumerMap[id] ?? null, selector: selectorMap[id] ?? null,
    consumerStatus: verifiedSurfaces.has(id) ? 'fully-integrated-and-runtime-verified' : partialSurfaces.has(id) ? 'partially-integrated' : consumerMap[id] ? 'integrated-but-runtime-unverified' : futureSurfaces.has(id) ? 'prepared-for-future' : 'existing-interface-awaiting-migration',
    renderingContext: id === 'channelDrawer' ? 'Guide and Player channel side panels; the Guide retains a separate dismiss scrim' : role === 'Cinema' ? 'forced-dark playback subtree; video remains a native media surface' : role === 'Modal' ? 'dialog or sheet portal on document root' : 'application webview',
    fallback: 'Opaque theme-derived fill with no backdrop sampling when transparency is reduced or backdrop-filter is unsupported.',
    customisation: consumerMap[id] ? 'inherits global and role defaults; individual numeric overrides are supported' : 'No production consumer yet; this role remains registered for future use.',
  })),
}
const previousRoleRegister = JSON.parse(await readFile(roleOutput, 'utf8'))
await writeFile(roleOutput, `${JSON.stringify(preserveMaterialRoleMetadata(previousRoleRegister, roleRegister), null, 2)}\n`)
console.log(`Wrote ${declarations.length} material and appearance declarations to ${path.relative(root, output)}`)
