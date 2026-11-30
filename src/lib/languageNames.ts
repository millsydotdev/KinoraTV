// Readable names for stream language codes. HLS manifests carry BCP 47 tags in LANGUAGE, but
// many providers put ISO 639-2 codes there instead (both "fra" and the bibliographic "fre"), and
// some repeat the code as the track NAME. Names come from Intl.DisplayNames in English, matching
// the rest of the UI copy.

// ISO 639-2 three-letter codes (terminology and bibliographic) for languages common in TV
// streams, mapped to the two-letter code Intl understands.
const ISO_639_2_TO_1: Readonly<Record<string, string>> = {
  ara: 'ar', bul: 'bg', cat: 'ca', ces: 'cs', cze: 'cs', chi: 'zh', zho: 'zh', cym: 'cy', wel: 'cy',
  dan: 'da', deu: 'de', ger: 'de', ell: 'el', gre: 'el', eng: 'en', est: 'et', eus: 'eu', baq: 'eu',
  fas: 'fa', per: 'fa', fin: 'fi', fra: 'fr', fre: 'fr', gle: 'ga', glg: 'gl', heb: 'he', hin: 'hi',
  hrv: 'hr', hun: 'hu', hye: 'hy', arm: 'hy', ind: 'id', isl: 'is', ice: 'is', ita: 'it', jpn: 'ja',
  kat: 'ka', geo: 'ka', kor: 'ko', kur: 'ku', lav: 'lv', lit: 'lt', mkd: 'mk', mac: 'mk', msa: 'ms',
  may: 'ms', nld: 'nl', dut: 'nl', nor: 'no', nob: 'nb', nno: 'nn', pol: 'pl', por: 'pt', pan: 'pa',
  ron: 'ro', rum: 'ro', rus: 'ru', slk: 'sk', slo: 'sk', slv: 'sl', spa: 'es', sqi: 'sq', alb: 'sq',
  srp: 'sr', swe: 'sv', tam: 'ta', tel: 'te', tha: 'th', tur: 'tr', ukr: 'uk', urd: 'ur', vie: 'vi',
  ben: 'bn', fil: 'fil', tgl: 'tl', afr: 'af', swa: 'sw', mlt: 'mt', bos: 'bs', aze: 'az', kaz: 'kk',
  uzb: 'uz', mon: 'mn', nep: 'ne', sin: 'si', khm: 'km', lao: 'lo', mya: 'my', bur: 'my', amh: 'am',
  som: 'so', yue: 'yue', gsw: 'gsw', ltz: 'lb', fao: 'fo', bre: 'br', gla: 'gd', cor: 'kw',
}

const SPECIAL: Readonly<Record<string, string>> = {
  und: 'Unknown language',
  mul: 'Multiple languages',
  zxx: 'No spoken language',
  mis: 'Unknown language',
  qaa: 'Original language',
}

const TAG = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i

let displayNames: Intl.DisplayNames | null | undefined
function names(): Intl.DisplayNames | null {
  if (displayNames === undefined) {
    try {
      displayNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })
    } catch {
      displayNames = null
    }
  }
  return displayNames
}

/** A readable language name for a stream code, or null when the code is not recognised. */
export function languageName(code: string | null | undefined): string | null {
  const raw = (code ?? '').trim()
  if (!raw || !TAG.test(raw)) return null
  const [first = '', ...rest] = raw.split('-')
  const base = first.toLowerCase()
  if (SPECIAL[base]) return SPECIAL[base]
  const primary = ISO_639_2_TO_1[base] ?? base
  const tag = [primary, ...rest].join('-')
  try {
    const name = names()?.of(tag)
    // With fallback 'none', unknown codes give undefined; some engines echo the code instead.
    if (name && name.toLowerCase() !== tag.toLowerCase()) return name
  } catch {
    // Invalid tag for this engine.
  }
  return null
}

export interface TrackLike {
  id: number
  name?: string | null
  lang?: string | null
}

/** Label for an audio or subtitle track: the stream's own name unless it is just a code. */
export function trackLabel(track: TrackLike): string {
  const name = (track.name ?? '').trim()
  const lang = (track.lang ?? '').trim()
  if (name) {
    // Only treat the name as a code when it repeats the track language or is a known code, so
    // labels such as "SDH" or "AD" are never misread as obscure languages.
    const lower = name.toLowerCase()
    const looksLikeCode = lower === lang.toLowerCase() || lower in ISO_639_2_TO_1 || /^[a-z]{2}(?:-[a-z0-9]{2,8})?$/i.test(name)
    return (looksLikeCode && languageName(name)) || name
  }
  if (lang) return languageName(lang) ?? lang.toUpperCase()
  return `Track ${track.id + 1}`
}
