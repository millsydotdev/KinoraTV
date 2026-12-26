import { defaultPrefs } from '../../state/store'
import { resolveGeometry } from '../../lib/geometry'
import { ACCENT_ROLES, ACCENT_ROLE_LABELS, defaultAccentRoleValue } from '../../lib/theme'
import { MATERIAL_ACTIVE_SURFACES, MATERIAL_SURFACES, type MaterialProperty } from '../../lib/material'
import { BINDABLE_ACTIONS } from '../../lib/inputManager'
import { DEFAULT_AI_VOICE_CONFIG } from '../../lib/voiceAndAgent'

type ItemDetails = { defaultValue?: string; description?: string; dependency?: string; nativeOnly?: boolean; fallbackRowId?: string }
const item = (section: string, label: string, rowId: string, keywords: string, details: ItemDetails = {}) => ({ section, label, rowId, keywords, ...details })
const yesNo = (value: boolean) => value ? 'On' : 'Off'
const percent = (value: number) => `${Math.round(value * 100)}%`
const preview = 'Changes the appearance draft; use Apply changes to save.'
const materialDependency = 'Requested effects depend on rendering tier, surface and accessibility settings.'
const native = 'Requires the Kinora desktop app and the applicable capability.'
const appearance = (label: string, id: string, keywords: string, defaultValue?: string, dependency = preview, fallbackRowId?: string) => item('appearance', label, id, keywords, { defaultValue, dependency, fallbackRowId })
const roles = [['structural', 'Structural surfaces'], ['floating', 'Floating surfaces'], ['control', 'Controls'], ['artwork', 'Artwork'], ['navigation', 'Navigation'], ['player', 'Player']] as const
const materialProperties = [['opacity','Background opacity','Surface opacity'],['blur','Backdrop blur','Surface blur'],['saturation','Backdrop saturation','Surface saturation'],['tint','Tint intensity','Surface tint'],['edge','Edge visibility','Surface edge'],['highlight','Edge highlight','Surface highlight'],['reflection','Reflection','Surface reflection'],['shadow','Shadow','Surface shadow'],['elevation','Elevation','Surface elevation'],['depth','Material depth','Surface depth'],['ambient','Ambient illumination','Surface ambient illumination']] as const satisfies readonly (readonly [MaterialProperty,string,string])[]

// Static action identities only; private profile names, source URLs and secrets stay out of search.
export const extraSettingLinks = [
  appearance('Coordinated look presets','appearance-presets-title','spatial classic cinematic choose look visual theme'),
  appearance('Spatial environment','appearance-environment','spatial glass environment neutral mineral warm cool palette lighting'),
  item('appearance','Import or export looks','set-import-or-export-looks','my looks portable json import export download',{description:'Appearance values only. Export requires a saved look.'}),
  appearance('Geometry intensity','appearance-geometry-intensity','geometry corners radius intensity shape control size',`${defaultPrefs.geometry.intensity}%`),
  ...roles.map(([role,title])=>appearance(`${title} corner radius`,`geometry-role-${role}`,`geometry radius corners rounded ${title}`,`${resolveGeometry(defaultPrefs.geometry).values[role]} px`)),
  appearance('Global text scale','appearance-global-text-scale','text size font scale typography zoom accessibility',`${defaultPrefs.typography.textScale}%`),
  appearance('Heading scale','appearance-heading-scale','typography heading title font size scale',`${defaultPrefs.typography.headingScale}%`),
  appearance('Supporting text scale','appearance-supporting-scale','supporting body subtitle metadata font size text',`${defaultPrefs.typography.supportingScale}%`),
  appearance('Text line height','appearance-line-height','typography line height spacing readability',String(defaultPrefs.typography.lineHeight)),
  appearance('Font weight','appearance-font-weight','typography font weight light standard strong bold',defaultPrefs.typography.weight),
  appearance('Typography density','appearance-typography-density','typography density compact standard line space',defaultPrefs.typography.density),
  appearance('Custom accent colour','appearance-custom-accent','colour color custom picker primary accent hex',defaultPrefs.customAccent),
  appearance('Accent distribution','appearance-accent-distribution','colour accent distribution minimal balanced immersive custom role',defaultPrefs.appearance.accentDistribution),
  appearance('Accent intensity','appearance-accent-intensity','colour intensity illumination highlights accent',percent(defaultPrefs.appearance.accentIntensity)),
  appearance('Secondary accent source','appearance-secondary-source','companion secondary accent automatic inherited custom colour',defaultPrefs.appearance.secondaryAccentMode),
  appearance('Secondary accent colour','appearance-secondary-colour','companion secondary custom colour color picker',undefined,'Select Custom override to enable this colour.','appearance-secondary-source'),
  appearance('Environmental tint colour','appearance-environment-tint','environment tint colour warm cool lighting custom'),
  ...ACCENT_ROLES.map((role)=>appearance(`${ACCENT_ROLE_LABELS[role]} accent influence`,`accent-role-${role}`,`accent role custom influence ${ACCENT_ROLE_LABELS[role]}`,percent(defaultAccentRoleValue('balanced',role)),'Choose Custom accent distribution, or retain an existing role override, to edit individual roles. Reset inherits the current distribution.','appearance-accent-distribution')),
  ...materialProperties.flatMap(([property,globalLabel,surfaceLabel])=>[
    appearance(globalLabel,`material-global-${property}`,`material glass global ${property} ${globalLabel}`,property==='blur'?`${defaultPrefs.material.values[property]} px`:percent(defaultPrefs.material.values[property]),materialDependency),
    appearance(surfaceLabel,`material-surface-${property}`,`material glass current surface override ${property} ${surfaceLabel}`,'Inherit role or global value',`Select the application surface first. ${materialDependency}`),
  ]),
  appearance('Application surface','material-surface',`material role selected surface ${MATERIAL_ACTIVE_SURFACES.map((surface)=>MATERIAL_SURFACES[surface][1]).join(' ')}`,'Sidebar','Choose the surface whose requested and effective settings are shown.'),
  appearance('Show artwork backgrounds on pages','appearance-show-artwork-backgrounds','artwork cinematic background backdrop display',yesNo(defaultPrefs.showArtworkBackgrounds)),
  appearance('Animated transitions','appearance-animated-transitions','animated transition motion animation page',yesNo(defaultPrefs.animatedTransitions)),
  appearance('Reduce motion','appearance-reduce-motion','accessibility reduce motion animations',yesNo(defaultPrefs.reduceMotion)),
  appearance('Reduce transparency','appearance-reduce-transparency','accessibility solid surfaces transparent blur disable',yesNo(defaultPrefs.reduceTransparency)),
  appearance('Show media ratings','appearance-show-media-ratings','media ratings IMDb TMDb card badge display',yesNo(defaultPrefs.showMediaRatings),'Only source-supported rating information is shown.'),
  appearance('Toggle text size','appearance-toggle-text-size','text size large standard accessibility typography',defaultPrefs.textSize,'Changes the active profile’s text-size preference.'),
  appearance('Interface density','appearance-interface-density','density compact comfortable spacious interface spacing',defaultPrefs.density,'Changes the active profile’s interface density.'),
  item('appearance','Popout live preview','appearance-live-preview','live preview popout theme example',{description:'Open the illustrative interface preview; search does not open the popout.'}),
  item('casting','Scan for casting receivers','setting-cast-scan','cast network scan find discover receiver device',{nativeOnly:true,dependency:'Requires the desktop app and an available local network. Search does not start discovery.'}),
  item('casting','Disconnect active receiver','setting-cast-disconnect','cast receiver disconnect end session',{dependency:'Requires an active casting session. Search does not disconnect it.',fallbackRowId:'setting-cast-scan'}),
  item('casting','Receiver volume','setting-cast-volume','cast receiver speaker volume audio level',{dependency:'Requires an active casting session; volume is reported by the receiver.',fallbackRowId:'setting-cast-scan'}),
  item('data','Run or resume setup','set-run-setup','first run onboarding setup continue resume recovery restart',{description:'Find the current setup or recovery action without starting, resetting or changing setup.'}),
  item('shortcuts','Scan for controllers','setting-input-scan','find scan detection gamepad remote controller',{dependency:'Controller detection depends on available connected hardware. Search does not scan.'}),
  item('shortcuts','Live input tester','setting-input-tester','verify controller keyboard remote detection live input test',{description:'Read actual input events detected by this session; no controller is simulated.'}),
  item('shortcuts','Reset custom input bindings','setting-input-reset-all','reset defaults remap keyboard remote controller bindings',{description:'Find the reset action without resetting any binding.',defaultValue:'No custom overrides'}),
  ...BINDABLE_ACTIONS.map(spec=>item('shortcuts','Remap '+spec.label,'setting-input-remap-'+spec.action,'key binding shortcut controller remote remap '+spec.label+' '+spec.defaultKeyLabel,{description:spec.description,defaultValue:spec.defaultKeyLabel,dependency:'Press Bind, then deliberately enter a keyboard, remote or controller button.'})),
  item('casting','Google Cast (Chromecast)','set-google-cast-chromecast','cast chromecast receiver HLS video',{nativeOnly:true,dependency:native}),
  item('casting','Apple AirPlay','set-apple-airplay','apple airplay casting receiver planned unsupported',{description:'AirPlay discovery and streaming are planned, not currently offered.'}),
  item('casting','Enable Casting','set-casting-is-off','casting enable feature flag receiver',{dependency:'The Enable Casting control is visible when casting is off.',fallbackRowId:'set-dlna-upnp-av'}),
  item('storage','Total Capacity','set-total-capacity','storage total capacity volume mount disk',{description:'Combined capacity of configured library volumes, not all device storage.'}),
  item('dvr','Disk usage','set-disk-usage','DVR recording disk use available free capacity',{nativeOnly:true,dependency:'Requires desktop recording-storage telemetry; unavailable space is never reported as zero.',fallbackRowId:'set-storage-directory'}),
  item('sources','Keeping sources','set-keeping-sources','source persistence offline saved privacy address programme guide',{description:'Review local persistence and source-address privacy.'}),
  item('privacy','Stream Address Obfuscation','set-stream-address-obfuscation','opaque stream address guarded native playback privacy',{nativeOnly:true,dependency:native}),
  item('appearance','Navigation density','settings-navigation-density','sidebar navigation compact comfortable density',{defaultValue:'Comfortable'}),
  item('profiles','Bedtime starts at','set-bedtime-starts-at','kids child bedtime hour curfew start evening',{defaultValue:'20:00',dependency:'Enable Kids bedtime curfew first.',fallbackRowId:'set-enable-kids-bedtime-curfew'}),
  item('profiles','Daily screen-time allowance','set-daily-screen-time-allowance','kids child daily limit screen time allowance minutes',{defaultValue:'60 minutes',dependency:'Enable Kids bedtime curfew first.',fallbackRowId:'set-enable-kids-bedtime-curfew'}),
  item('profiles','Parental Lock PIN','set-parental-lock-pin','parental pin passcode change remove set protection lock lockout kids household switch',{defaultValue:'No PIN configured',description:'Review the household PIN protecting switches from Kids to adult profiles. Individual profile PINs and Kids content restrictions are separate. Search does not display or change the PIN.'}),
  item('playback','Custom User-Agent','set-custom-user-agent','custom user agent header string identity client request',{defaultValue:'None',dependency:'Choose a non-default User-Agent profile first.',fallbackRowId:'set-user-agent-profile'}),
  item('sources','Manage sources','set-manage-sources','source add manage playlist xmltv server provider',{description:'Open Sources to add, edit or remove configured media sources; searching does not change them.'}),
  item('sources','Last refresh attempt','set-last-refresh-attempt','source refresh last attempted timestamp status',{description:'Read the last attempted refresh time, not a successful refresh claim.',defaultValue:'Never'}),
  item('sources','Stream health & failures','set-stream-health-failures','source health stream offline errors retry failure',{description:'Review playback health, not background stream probing.'}),
  item('sources','Xtream provider failover & mirrors','set-xtream-provider-failover-mirrors','xtream mirrors servers backup failover',{dependency:'Manage mirrors on the configured provider’s Active Sources card.'}),
  item('storage','Scan Library','set-scan-library','native local media scan rescan folder files index refresh',{nativeOnly:true,dependency:native,fallbackRowId:'set-local-folders'}),
  item('storage','Storage volumes','set-storage-volumes','local disk capacity mount volume refresh file manager',{dependency:'Volume capacity and file-manager actions require applicable native support.'}),
  item('storage','Media indexed by Kinora','set-media-indexed-by-kinora','indexed storage bytes local personal media library',{description:'Review the indexed media size reported by the local library; this is not total disk capacity.',dependency:'Depends on configured local media and current indexing information.'}),
  item('data','Clear viewing history','set-clear-viewing-history','clear delete history recently watched resume points',{description:'Search does not remove viewing history.'}),
  item('data','Platform Operating Mode','set-platform-operating-mode','standalone server client mode home network',{defaultValue:'Standalone',dependency:'Server and client modes require the desktop app.'}),
  item('data','Server connection','set-server-connection','network client server connection HTTPS pair PIN fingerprint scan LAN sync disconnect',{nativeOnly:true,dependency:'Choose Client mode and verify server TLS fingerprint before pairing.',fallbackRowId:'set-platform-operating-mode'}),
  item('data','Server address','settings-server-address','network server URL HTTPS address client pair',{nativeOnly:true,dependency:'Requires Client mode.',fallbackRowId:'set-platform-operating-mode'}),
  item('data','Server pairing PIN','settings-server-pin','network paired server pin code credentials',{nativeOnly:true,dependency:'Requires Client mode and the server pairing PIN.',fallbackRowId:'set-platform-operating-mode'}),
  item('data','Server TLS fingerprint','settings-server-fingerprint','SHA-256 tls certificate fingerprint secure client pairing',{nativeOnly:true,dependency:'Requires Client mode. Verify the fingerprint shown on the server.',fallbackRowId:'set-platform-operating-mode'}),
  item('data','Type a Kinora command','settings-ai-command','AI local intent typed command assistant',{description:'Search does not execute a command.'}),
  item('data','Opt-in Push-to-Talk Mic','settings-ai-microphone','voice microphone permission push to talk speech recognition',{defaultValue:yesNo(DEFAULT_AI_VOICE_CONFIG.microphoneEnabled),dependency:'Requires supported speech recognition and deliberate activation.'}),
  item('data','Spoken Replies','settings-ai-spoken-replies','voice audio spoken replies speech',{defaultValue:yesNo(DEFAULT_AI_VOICE_CONFIG.spokenResponsesEnabled),dependency:'Requires an available speech output.'}),
  item('data','External AI provider','settings-ai-provider','external AI Ollama OpenAI compatible API agent bridge provider',{defaultValue:'Built-in local intent engine only',dependency:'External AI transports are unavailable in this build.'}),
  item('data','External AI endpoint','settings-ai-endpoint','external AI endpoint URL HTTPS Ollama compatible API',{dependency:'External AI transport is unavailable in this build, even with a saved endpoint. Built-in commands remain local.',fallbackRowId:'settings-ai-provider'}),
  item('data','Trakt Account Integration','set-trakt-account-integration','Trakt scrobble account synchronization viewing history',{dependency:'Requires an authorized Trakt account.'}),
  item('data','Artwork & image cache','set-artwork-image-cache','artwork image thumbnail cache clear offline storage',{dependency:'Clearing native thumbnails requires the desktop app.'}),
  item('data','Restore sample library','set-restore-sample-library','sample demo restore activity fictional library',{dependency:'Available in sample mode.',fallbackRowId:'set-sample-mode'}),
  item('data','Restore sample sources','set-restore-sample-sources','sample demo restore fictional sources',{dependency:'Available in sample mode.',fallbackRowId:'set-sample-mode'}),
  item('data','Empty the library','set-empty-the-library','empty clear delete library favourites watchlist progress history',{description:'Find the confirmation; search does not remove anything.'}),
  item('data','Erase all data (Factory reset)','set-erase-all-data-factory-reset','erase factory reset all data sources profiles restart',{description:'Find the explicit reset confirmation; search does not erase anything.'}),
  item('about','Automatic update checks','set-automatic-update-checks','software update automatic startup official release check',{nativeOnly:true,dependency:'Requires the installed app; installation requires confirmation.',fallbackRowId:'set-updates'}),
  item('about','Third-party notices','set-third-party-notices','software libraries third party license licence notice',{description:'Read the licence notices for the packages shipped with Kinora.'}),
  item('notifications','Active reminders','set-active-reminders','notifications upcoming programmes reminder count',{description:'Review the current scheduled-reminder count.'}),
  ...([
    ['Play / Pause','set-play-pause','space toggle playback'],['Fullscreen','set-fullscreen','F fullscreen video'],['Mute Volume','set-mute-volume','mute audio'],['Seek -10s / +10s','set-seek-10s-10s','seek backward forward ten seconds'],['Volume Level','set-volume-level','increase decrease volume'],['Subtitles','set-subtitles','captions subtitle track'],['Direct Channel Keypad','set-direct-channel-keypad','numeric channel tune remote'],['Next / Previous Channel','set-next-previous-channel','channel up down tune'],['Directional Remote','set-directional-remote','remote directional arrow D-pad'],['Back / Return','set-back-return','back escape sheet close'],['Red Button (F1)','set-red-button-f1','library favourites remote red'],['Green Button (F2)','set-green-button-f2','TV guide remote green'],['Yellow Button (F3)','set-yellow-button-f3','command palette search remote yellow'],['Blue Button (F4)','set-blue-button-f4','sources discovery remote blue'],
  ] as const).map(([label,id,keywords])=>item('shortcuts',label,id,keywords,{description:'Read the existing keyboard or remote shortcut; search does not perform the action.'})),
  item('about','Active data directory','set-active-data-directory','local data directory settings storage path',{nativeOnly:true,dependency:'The desktop app reports the location when available; browser previews cannot report it.',fallbackRowId:'set-updates'}),
  item('about','Kinora Server compatibility','set-kinora-server-compatibility','server version compatibility connected client',{dependency:'Shown when a server compatibility result exists.',fallbackRowId:'set-updates'}),
  item('about','Your content','set-your-content','source content ownership lawful media personal library',{description:'Kinora plays the sources you add.'}),
  item('about','Hanken Grotesk','set-hanken-grotesk','interface typeface font SIL open font license',{description:'Find the shipped typeface licence information.'}),
  item('privacy','Encrypted Credential Vault','set-encrypted-credential-vault','privacy encrypted vault credentials authentication',{nativeOnly:true,dependency:native}),
  item('privacy','Application Telemetry','set-application-telemetry','privacy tracking analytics telemetry collection',{description:'Read the strict no-tracking policy; this is information, not a switch.'}),
  item('privacy','Crash Reports','set-crash-reports','privacy crash reports local diagnostic consent',{description:'Read the local-only crash-report policy; no automatic transmission is offered.'}),
  item('genres','Provider category mapping','settings-genre-mapping','genre normalize normalise raw provider custom mapping category',{description:'Find the existing form without saving a mapping.'}),
  item('genres','Live normalisation classifier test','genre-mapping-test-input','genre category classifier normalization mapping test',{description:'Try a category without saving a mapping.'}),
]
