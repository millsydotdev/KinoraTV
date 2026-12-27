import assert from 'node:assert/strict'

/** Actual browser font bytes and rendered font family, not a timer or ready flag alone. */
export async function captureOverlayFonts(page) {
  const receipt = await page.evaluate(async () => {
    await document.fonts.ready
    const faces = await document.fonts.load('16px "Hanken Grotesk Variable"', 'Kinora overlays')
    const context = document.createElement('canvas').getContext('2d')
    if (!context) throw Error('Actual browser canvas font measurement unavailable')
    context.font = '16px "Hanken Grotesk Variable"'
    const hankenWidth = context.measureText('Kinora overlays').width
    context.font = '16px sans-serif'
    const fallbackWidth = context.measureText('Kinora overlays').width
    return {
      loaded: faces.length > 0 && faces.every(face => face.status === 'loaded'),
      hankenWidth, fallbackWidth, bodyFont: getComputedStyle(document.body).fontFamily,
      loadedFaces: [...document.fonts].filter(face => face.family.includes('Hanken Grotesk') && face.status === 'loaded').length,
    }
  })
  assert.ok(receipt.loaded && receipt.loadedFaces > 0 && receipt.hankenWidth > 0 &&
    receipt.fallbackWidth > 0 && receipt.bodyFont.includes('Hanken Grotesk'), JSON.stringify({ invalidRenderer: receipt }))
  return receipt
}
