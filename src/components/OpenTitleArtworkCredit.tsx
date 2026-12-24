import { verifiedOpenTitleArtwork } from '../lib/openTitleArtwork'

export function OpenTitleArtworkCredit({ owner, sourceUrl, fitted = false }: { owner?: string; sourceUrl?: string | null; fitted?: boolean }) {
  const credit = verifiedOpenTitleArtwork(owner, sourceUrl)
  if (!credit) return null
  return (
    <p className="open-title-artwork-credit" data-artwork-role={credit.role} data-artwork-owner={credit.owner}>
      <a href={credit.sourceUrl} target="_blank" rel="noreferrer">{credit.title}</a>
      {' · '}<a href={credit.creditUrl} target="_blank" rel="noreferrer">{credit.creator}</a>
      {' · '}<a href={credit.licenceUrl} target="_blank" rel="noreferrer">{credit.licence}</a>
      {credit.role === 'poster' ? ' · Fitted poster; not a film still.' : fitted ? ' · Promotional artwork, fitted.' : ' · Promotional artwork, cropped to fit banner.'}
    </p>
  )
}
