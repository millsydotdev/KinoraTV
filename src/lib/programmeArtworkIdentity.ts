import type { Programme, Channel } from '../data/types'
import { artworkEngine, isGenericOrPromoGraphic } from '../data/artworkEngine'

/** A previous XMLTV icon is not evidence for a refreshed guide row. Only the
 * current row's supplied icon, or independently verified exact-owner art, can
 * be used. Never accept another airing merely because the channel/title match. */
export function exactProgrammeEnrichment(programme?: Programme | null, channel?: Channel | null): string | null {
  if (!programme?.id || !channel?.id || programme.channelId !== channel.id) return null
  // A generic programme title is not independent identity evidence. The source's
  // current icon is handled separately and is intentionally not blocked here.
  if (/^(news|न्यूज़|breaking news|daily news|weather|मौसम|special|स्पेशल|आस्था स्पेशल|आस्था भजन स्पेशल|teleshopping|shopping|live|off air|no information)$/i.test(programme.title.trim())) return null
  const id = `epg:${programme.id}`
  const record = artworkEngine.getArtwork(id, 'epg-programme-artwork')
  // Existing external registry rows carry no independently admitted current
  // airing/rights binding. The only eligible independent record here is local;
  // its source admission is independent of metadata-provider settings. Avoid
  // reading and parsing those settings for every programme miss/card render.
  if (!record || record.sourceProvider !== 'local' || record.verificationStatus !== 'verified' ||
      record.artworkType !== 'epg-programme-artwork' || typeof record.sourceUrl !== 'string' || !record.sourceUrl.trim() ||
      (record.id!==id&&record.id!==`epg-programme-artwork:${id}`) || record.contentId !== id ||
      record.sourceIdentifier !== channel.id || record.title !== programme.title ||
      record.sourceUrl === channel.logoUrl ||
      /\/tv-logo\/|\/channel-logo\/|channel_icon|\/logos?\/|title[-_]logo|wordmark|clearart/i.test(record.sourceUrl) ||
      isGenericOrPromoGraphic(record.sourceUrl, programme.title)) return null
  return record.sourceUrl
}
