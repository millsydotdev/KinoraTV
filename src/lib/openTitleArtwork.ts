/** Exact owner and file-specific licence receipts, not a blanket licence for open films or their artwork. */
const verifiedOpenTitleArtworkFiles = [{
  role: 'poster',
  owner: 'movie:big-buck-bunny',
  url: 'https://upload.wikimedia.org/wikipedia/commons/c/c5/Big_buck_bunny_poster_big.jpg',
  title: 'Big Buck Bunny poster',
  creator: 'Blender Foundation',
  creditUrl: 'https://www.bigbuckbunny.org/',
  sourceUrl: 'https://commons.wikimedia.org/wiki/File:Big_buck_bunny_poster_big.jpg',
  licence: 'CC BY 3.0',
  licenceUrl: 'https://creativecommons.org/licenses/by/3.0/',
}, {
  role: 'backdrop',
  owner: 'movie:big-buck-bunny',
  url: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/Bunny-bow.png',
  title: 'Bunny-bow promotional artwork',
  creator: 'Blender Foundation',
  creditUrl: 'https://www.bigbuckbunny.org/',
  sourceUrl: 'https://commons.wikimedia.org/wiki/File:Bunny-bow.png',
  licence: 'CC BY 3.0',
  licenceUrl: 'https://creativecommons.org/licenses/by/3.0/',
}] as const

/** Only an exact current owner and exact decoded/source candidate URL can show this credit. */
export function verifiedOpenTitleArtwork(owner?: string, sourceUrl?: string | null) {
  return verifiedOpenTitleArtworkFiles.find(receipt => receipt.owner === owner && receipt.url === sourceUrl)
}

export function verifiedOpenTitlePoster(owner?: string, sourceUrl?: string | null) {
  const receipt = verifiedOpenTitleArtwork(owner, sourceUrl)
  return receipt?.role === 'poster' ? receipt : undefined
}
