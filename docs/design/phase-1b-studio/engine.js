/* Kinora Phase 1B Shared Studio Engine:
   - Exact contrast-aware theme math ported from src/lib/theme.ts
   - Complete Tabler-matching SVG icon set (zero Unicode/emoji UI icons)
   - Shared KPlayMark brand logo & persistent studio control bar */

export const ACCENTS = {
  red: '#e50d24',
  orange: '#f97316',
  amber: '#e8a33a',
  green: '#22c55e',
  teal: '#0b7d74',
  cyan: '#06b6d4',
  blue: '#2f6fd6',
  violet: '#7c4ddb',
  pink: '#db2777',
};

export const THEME_BG = {
  dark: '#14171f',
  midnight: '#141c2e',
  dim: '#28303e',
  slate: '#1b2332',
  oled: '#121215',
  light: '#eef0f4',
};

export const THEME_PRESETS = [
  { id: 'kinora-default', name: 'Kinora Red', theme: 'dark', accent: 'red' },
  { id: 'midnight-slate', name: 'Midnight', theme: 'midnight', accent: 'blue' },
  { id: 'dim-charcoal', name: 'Dim Graphite', theme: 'dim', accent: 'amber' },
  { id: 'slate-cinema', name: 'Mineral Slate', theme: 'slate', accent: 'teal' },
  { id: 'pure-oled', name: 'OLED Pure Black', theme: 'oled', accent: 'red' },
  { id: 'violet-night', name: 'Amethyst', theme: 'dark', accent: 'violet' },
  { id: 'ocean-cyan', name: 'Ocean', theme: 'midnight', accent: 'cyan' },
  { id: 'daylight', name: 'Daylight', theme: 'light', accent: 'blue' },
];

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16));
}
function rgbToHex(c) {
  return '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function mixHex(a, b, t) {
  const ca = hexToRgb(a), cb = hexToRgb(b);
  return rgbToHex(ca.map((v, i) => v + (cb[i] - v) * t));
}

export function computeAccentTokens(hex, theme) {
  const bg = THEME_BG[theme] || THEME_BG.dark;
  const ink = contrastRatio('#ffffff', hex) >= contrastRatio('#111318', hex) ? '#ffffff' : '#111318';
  const toward = theme === 'light' ? '#000000' : '#ffffff';
  let text = hex;
  for (let t = 0.05; contrastRatio(text, bg) < 4.5 && t <= 1; t += 0.05) {
    text = mixHex(hex, toward, t);
  }
  return {
    accent: hex,
    ink,
    text,
    inkRatio: contrastRatio(ink, hex),
    textRatio: contrastRatio(text, bg),
  };
}

/* Real Tabler-matching 1.75px stroke SVG icons (Zero Unicode/Emoji UI icons!) */
const ICON_PATHS = {
  home: '<path d="M5 12l-2 0l9 -9l9 9l-2 0"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7"/><path d="M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6"/>',
  tv: '<rect x="3" y="7" width="18" height="13" rx="2"/><polyline points="16 3 12 7 8 3"/>',
  calendar: '<rect x="4" y="5" width="16" height="16" rx="2"/><line x1="16" y1="3" x2="16" y2="7"/><line x1="8" y1="3" x2="8" y2="7"/><line x1="4" y1="11" x2="20" y2="11"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  rotateCw: '<path d="M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"/>',
  record: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
  film: '<rect x="4" y="4" width="16" height="16" rx="2"/><line x1="8" y1="4" x2="8" y2="20"/><line x1="16" y1="4" x2="16" y2="20"/><line x1="4" y1="8" x2="8" y2="8"/><line x1="4" y1="16" x2="8" y2="16"/><line x1="16" y1="8" x2="20" y2="8"/><line x1="16" y1="16" x2="20" y2="16"/>',
  series: '<rect x="3" y="5" width="18" height="14" rx="2"/><line x1="7" y1="15" x2="17" y2="15"/>',
  library: '<path d="M12 4l-8 4l8 4l8 -4l-8 -4"/><path d="M4 12l8 4l8 -4"/><path d="M4 16l8 4l8 -4"/>',
  sources: '<path d="M18.364 19.364a9 9 0 1 0 -12.728 0"/><path d="M15.536 16.536a5 5 0 1 0 -7.072 0"/><circle cx="12" cy="13" r="1"/>',
  radio: '<path d="M14 3l-9.371 3.749a1 1 0 0 0 -.629 .928v11.323a1 1 0 0 0 1 1h14a1 1 0 0 0 1 -1v-11a1 1 0 0 0 -1 -1h-14.5"/><circle cx="9" cy="14" r="2"/><line x1="15" y1="12" x2="17" y2="12"/><line x1="15" y1="16" x2="17" y2="16"/>',
  music: '<circle cx="6" cy="17" r="3"/><circle cx="16" cy="17" r="3"/><polyline points="9 17 9 4 19 4 19 17"/><line x1="9" y1="8" x2="19" y2="8"/>',
  podcast: '<path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M16.616 13.924a5 5 0 1 0 -9.23 0"/><path d="M20.307 15.469a9 9 0 1 0 -16.615 0"/><path d="M9 21l3 -9l3 9"/>',
  book: '<path d="M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0"/><path d="M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0"/><line x1="3" y1="6" x2="3" y2="19"/><line x1="12" y1="6" x2="12" y2="19"/><line x1="21" y1="6" x2="21" y2="19"/>',
  compass: '<circle cx="12" cy="12" r="9"/><polygon points="16 8 14 14 8 16 10 10 16 8"/>',
  settings: '<path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z"/><circle cx="12" cy="12" r="3"/>',
  search: '<circle cx="10" cy="10" r="7"/><line x1="21" y1="21" x2="15" y2="15"/>',
  bell: '<path d="M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6"/><path d="M9 17v1a3 3 0 0 0 6 0v-1"/>',
  sidebar: '<rect x="4" y="4" width="16" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/>',
  volume: '<path d="M15 8a5 5 0 0 1 0 8"/><path d="M17.7 5a9 9 0 0 1 0 14"/><path d="M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5"/>',
  mute: '<path d="M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5"/><path d="M16 10l4 4m0 -4l-4 4"/>',
  subtitles: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10.5 10a1.5 1.5 0 0 0 -3 0v4a1.5 1.5 0 0 0 3 0"/><path d="M16.5 10a1.5 1.5 0 0 0 -3 0v4a1.5 1.5 0 0 0 3 0"/>',
  audio: '<path d="M4 13m0 2a2 2 0 0 1 2 -2h1a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2h-1a2 2 0 0 1 -2 -2z"/><path d="M15 13m0 2a2 2 0 0 1 2 -2h1a2 2 0 0 1 2 2v3a2 2 0 0 1 -2 2h-1a2 2 0 0 1 -2 -2z"/><path d="M4 15v-3a8 8 0 0 1 16 0v3"/>',
  cast: '<path d="M3 19l.01 0"/><path d="M7 19a4 4 0 0 0 -4 -4"/><path d="M11 19a8 8 0 0 0 -8 -8"/><path d="M15 19h3a3 3 0 0 0 3 -3v-8a3 3 0 0 0 -3 -3h-12a3 3 0 0 0 -2.8 2"/>',
  pip: '<path d="M11 19h-6a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v4"/><rect x="14" y="14" width="7" height="5" rx="1"/>',
  fullscreen: '<path d="M4 8v-2a2 2 0 0 1 2 -2h2"/><path d="M4 16v2a2 2 0 0 0 2 2h2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M16 20h2a2 2 0 0 0 2 -2v-2"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  chevronLeft: '<polyline points="15 6 9 12 15 18"/>',
  chevronRight: '<polyline points="9 6 15 12 9 18"/>',
  chevronDown: '<polyline points="6 9 12 15 18 9"/>',
  chevronUp: '<polyline points="6 15 12 9 18 15"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  check: '<polyline points="5 12 10 17 20 7"/>',
  heart: '<path d="M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572"/>',
  info: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12.01" y2="8"/><polyline points="11 12 12 12 12 16 13 16"/>',
  activity: '<polyline points="3 12 7 12 10 4 14 20 17 12 21 12"/>',
  server: '<rect x="3" y="4" width="18" height="8" rx="3"/><rect x="3" y="12" width="18" height="8" rx="3"/><line x1="7" y1="8" x2="7" y2="8.01"/><line x1="7" y1="16" x2="7" y2="16.01"/>',
  filter: '<polygon points="4 4 20 4 14 12 14 19 10 21 10 12 4 4"/>',
  sliders: '<line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2" fill="var(--surface-1)"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2" fill="var(--surface-1)"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="11" cy="18" r="2" fill="var(--surface-1)"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><circle cx="12" cy="16" r="1"/><path d="M8 11v-4a4 4 0 0 1 8 0v4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/>',
  mic: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  speaker: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="14" r="3"/><line x1="12" y1="7" x2="12.01" y2="7"/>',
  camera: '<path d="M5 7h1a2 2 0 0 0 2 -2a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1a2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-9a2 2 0 0 1 2 -2"/><circle cx="12" cy="13" r="3"/>',
  users: '<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/><path d="M21 21v-2a4 4 0 0 0 -3 -3.85"/>',
  accessibility: '<circle cx="12" cy="12" r="9"/><path d="M10 16.5l2 -3l2 3m-2 -3v-2l3 -1m-6 0l3 1"/><circle cx="12" cy="7.5" r=".5" fill="currentColor"/>',
  command: '<path d="M7 9a2 2 0 1 1 2 -2v10a2 2 0 1 1 -2 -2h10a2 2 0 1 1 -2 2v-10a2 2 0 1 1 2 2h-10"/>',
  desktop: '<rect x="3" y="4" width="18" height="12" rx="1"/><line x1="7" y1="20" x2="17" y2="20"/><line x1="9" y1="16" x2="9" y2="20"/><line x1="15" y1="16" x2="15" y2="20"/>',
  mobile: '<rect x="6" y="3" width="12" height="18" rx="2"/><line x1="11" y1="4" x2="13" y2="4"/><line x1="12" y1="17" x2="12" y2="17.01"/>',
  gamepad: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 12h4m-2 -2v4"/><line x1="15" y1="11" x2="15" y2="11.01"/><line x1="18" y1="13" x2="18" y2="13.01"/>',
  skipNext: '<polygon points="4 5 14 12 4 19 4 5" fill="currentColor" stroke="none"/><line x1="18" y1="5" x2="18" y2="19"/>',
  skipPrev: '<polygon points="20 5 10 12 20 19 20 5" fill="currentColor" stroke="none"/><line x1="6" y1="5" x2="6" y2="19"/>',
  bookmark: '<path d="M9 4h6a2 2 0 0 1 2 2v14l-5 -3l-5 3v-14a2 2 0 0 1 2 -2"/>',
  folder: '<path d="M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2"/>',
  palette: '<path d="M12 21a9 9 0 0 1 0 -18c4.97 0 9 3.582 9 8c0 1.06 -.474 2.078 -1.318 2.828c-.844 .75 -1.989 1.172 -3.182 1.172h-2.5a2 2 0 0 0 -1 3.75a1.3 1.3 0 0 1 -1 2.25"/><circle cx="8.5" cy="10.5" r="1" fill="currentColor"/><circle cx="12.5" cy="7.5" r="1" fill="currentColor"/><circle cx="16.5" cy="10.5" r="1" fill="currentColor"/>',
  shield: '<path d="M12 3a12 12 0 0 0 8.5 3a12 12 0 0 1 -8.5 15a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3"/>',
  moon: '<path d="M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7"/>',
  contrast: '<circle cx="12" cy="12" r="9"/><path d="M12 17a5 5 0 0 0 0 -10v10" fill="currentColor"/>',
  warn: '<path d="M12 9v4"/><path d="M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0z"/><path d="M12 16h.01"/>',
  aspect: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 12v-3h3"/><path d="M17 12v3h-3"/>',
  news: '<path d="M16 6h3a1 1 0 0 1 1 1v11a2 2 0 0 1 -4 0v-13a1 1 0 0 0 -1 -1h-10a1 1 0 0 0 -1 1v12a3 3 0 0 0 3 3h11"/><line x1="8" y1="8" x2="12" y2="8"/><line x1="8" y1="12" x2="12" y2="12"/><line x1="8" y1="16" x2="12" y2="16"/>',
  download: '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2"/><polyline points="7 11 12 16 17 11"/><line x1="12" y1="4" x2="12" y2="16"/>',
  tag: '<path d="M7.5 7.5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M3 6v5.172a2 2 0 0 0 .586 1.414l7.71 7.71a2.41 2.41 0 0 0 3.408 0l5.592 -5.592a2.41 2.41 0 0 0 0 -3.408l-7.71 -7.71a2 2 0 0 0 -1.414 -.586h-5.172a3 3 0 0 0 -3 3z"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="1"/><path d="M9 9h6v6h-6z"/><path d="M3 10h2m-2 4h2m5 -11v2m4 -2v2m7 5h-2m2 4h-2m-5 7v-2m-4 2v-2"/>',
};

export function icon(name, size = 18) {
  const path = ICON_PATHS[name] || ICON_PATHS.info;
  return `<span class="ico" aria-hidden="true"><svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg></span>`;
}

export function kPlayMark(size = 24) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M6 5.5C6 4.7 6.7 4 7.5 4H10.5C11.3 4 12 4.7 12 5.5V26.5C12 27.3 11.3 28 10.5 28H7.5C6.7 28 6 27.3 6 26.5Z" fill="var(--accent)"/>
    <path d="M11 15L20.5 4.8C21 4.3 21.7 4 22.4 4H25C25.8 4 26.4 4.8 26 5.6L24 10L15.5 15.5Z" fill="var(--accent)"/>
    <path d="M15.5 16.5L24 22L26 26.4C26.4 27.2 25.8 28 25 28H22.4C21.7 28 21 27.7 20.5 27.2L11 17Z" fill="var(--accent)" opacity="0.82"/>
    <path d="M7.5 9.5C7.5 8.8 8.3 8.3 8.9 8.7L19 15.2C19.6 15.6 19.6 16.4 19 16.8L8.9 23.3C8.3 23.7 7.5 23.2 7.5 22.5Z" fill="var(--surface-sidebar)"/>
    <path d="M9.4 11.4C9.4 10.9 9.9 10.6 10.3 10.8L17 15.5C17.4 15.8 17.4 16.2 17 16.5L10.3 21.2C9.9 21.4 9.4 21.1 9.4 20.6Z" fill="var(--accent)"/>
  </svg>`;
}

const PREF_KEY = 'kinora.studio.v1b';
export function loadStudioState() {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) return { theme: 'dark', accent: '#e50d24', density: 'comfortable', direction: 'unified', reduceMotion: false, ...JSON.parse(raw) };
  } catch {}
  return { theme: 'dark', accent: '#e50d24', density: 'comfortable', direction: 'unified', reduceMotion: false };
}
export function saveStudioState(state) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(state)); } catch {}
}

export function applyStudioState(state) {
  const el = document.documentElement;
  el.dataset.theme = state.theme;
  el.dataset.density = state.density;
  el.dataset.direction = state.direction;
  el.dataset.motion = state.reduceMotion ? 'reduce' : 'full';
  const t = computeAccentTokens(state.accent, state.theme);
  const [r, g, b] = hexToRgb(t.accent);
  el.style.setProperty('--accent', t.accent);
  el.style.setProperty('--accent-rgb', `${r} ${g} ${b}`);
  el.style.setProperty('--accent-ink', t.ink);
  el.style.setProperty('--accent-text', t.text);
  el.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, ${state.theme === 'light' ? 0.13 : 0.16})`);
  el.style.setProperty('--accent-border', `rgba(${r}, ${g}, ${b}, ${state.theme === 'light' ? 0.34 : 0.40})`);
  el.style.setProperty('--accent-glow-color', `rgba(${r}, ${g}, ${b}, ${state.theme === 'light' ? 0.25 : 0.42})`);
  const aaBadge = document.getElementById('studioAaBadge');
  if (aaBadge) {
    aaBadge.textContent = `AA ${t.textRatio.toFixed(1)}:1 / Ink ${t.inkRatio.toFixed(1)}:1`;
  }
  window.dispatchEvent(new CustomEvent('kinora-studio-state', { detail: { ...state, tokens: t } }));
}

export function mountStudioBar(activePage) {
  const state = loadStudioState();
  const bar = document.createElement('header');
  bar.className = 'studio-chrome';
  bar.setAttribute('aria-label', 'Kinora Phase 1B Visual Design Studio Navigation');

  const pages = [
    { id: 'index', href: './index.html', label: 'Directions Lab (A / B / C)' },
    { id: 'screens', href: './screens.html', label: 'All 16 App Screens' },
    { id: 'player', href: './player.html', label: 'Player, 30-State Hub & 11 Submenus' },
    { id: 'components', href: './components.html', label: 'Component Library' },
    { id: 'responsive', href: './responsive.html', label: '12-Mode Responsive' },
  ];

  const swatchHtml = Object.entries(ACCENTS).map(([name, hex]) =>
    `<button type="button" class="studio-swatch${state.accent.toLowerCase() === hex ? ' is-active' : ''}" data-hex="${hex}" style="background:${hex}" title="Accent: ${name}" aria-label="Set accent to ${name}"></button>`
  ).join('');

  bar.innerHTML = `
    <div class="studio-chrome-group">
      <span style="display:inline-flex;align-items:center;gap:7px;margin-right:6px;">
        ${kPlayMark(20)}
        <strong style="font-family:var(--font-brand);font-size:13px;letter-spacing:0.05em;">KINORA STUDIO 1B</strong>
      </span>
      ${pages.map((p) => `<a class="studio-nav-link${p.id === activePage ? ' is-active' : ''}" href="${p.href}">${p.label}</a>`).join('')}
    </div>
    <div class="studio-chrome-group">
      <select id="stDirection" class="studio-select" aria-label="Visual direction">
        <option value="unified">Unified Synthesis</option>
        <option value="A">Direction A: Architectural Cinema</option>
        <option value="B">Direction B: Intelligent Floating</option>
        <option value="C">Direction C: Next-Gen Broadcast</option>
      </select>
      <select id="stTheme" class="studio-select" aria-label="Kinora theme">
        <option value="dark">Theme: Dark</option>
        <option value="midnight">Theme: Midnight</option>
        <option value="dim">Theme: Dim</option>
        <option value="slate">Theme: Slate</option>
        <option value="oled">Theme: OLED</option>
        <option value="light">Theme: Light</option>
      </select>
      <select id="stDensity" class="studio-select" aria-label="Density">
        <option value="comfortable">Density: Comfortable</option>
        <option value="compact">Density: Compact</option>
        <option value="spacious">Density: Spacious</option>
      </select>
      <div style="display:inline-flex;align-items:center;gap:4px;">${swatchHtml}<input id="stCustomHex" type="color" class="studio-color-input" value="${state.accent}" title="Custom accent color" aria-label="Custom accent color"/></div>
      <label style="display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--text-secondary);cursor:pointer;">
        <input id="stMotion" type="checkbox" ${state.reduceMotion ? 'checked' : ''} style="accent-color:var(--accent);"/> Reduce Motion
      </label>
      <span id="studioAaBadge" class="studio-chip studio-chip-aa tnum">AA 6.1:1</span>
      <span class="studio-chip studio-chip-demo">Prototype Simulation</span>
    </div>
  `;
  document.body.prepend(bar);

  const dirSel = document.getElementById('stDirection');
  const thmSel = document.getElementById('stTheme');
  const denSel = document.getElementById('stDensity');
  const hexInp = document.getElementById('stCustomHex');
  const motChk = document.getElementById('stMotion');
  dirSel.value = state.direction;
  thmSel.value = state.theme;
  denSel.value = state.density;

  const update = (patch) => {
    Object.assign(state, patch);
    saveStudioState(state);
    applyStudioState(state);
    bar.querySelectorAll('.studio-swatch').forEach((s) => s.classList.toggle('is-active', s.dataset.hex.toLowerCase() === state.accent.toLowerCase()));
    hexInp.value = state.accent;
  };

  dirSel.addEventListener('change', (e) => update({ direction: e.target.value }));
  thmSel.addEventListener('change', (e) => update({ theme: e.target.value }));
  denSel.addEventListener('change', (e) => update({ density: e.target.value }));
  hexInp.addEventListener('input', (e) => update({ accent: e.target.value }));
  motChk.addEventListener('change', (e) => update({ reduceMotion: e.target.checked }));
  bar.querySelectorAll('.studio-swatch').forEach((btn) => {
    btn.addEventListener('click', () => update({ accent: btn.dataset.hex }));
  });

  applyStudioState(state);
  return { state, update };
}

export function renderIcons(root = document) {
  root.querySelectorAll('[data-ico]').forEach((el) => {
    const name = el.getAttribute('data-ico');
    const size = Number(el.getAttribute('data-size') || 18);
    el.outerHTML = icon(name, size);
  });
}
