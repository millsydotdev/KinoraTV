const BLOCKS = new Set(['address', 'article', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul'])
const OMIT = new Set(['head', 'script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'canvas'])

export function htmlToText(raw: string, preserveParagraphs = false): string {
  if (typeof DOMParser === 'undefined') return ''
  const doc = new DOMParser().parseFromString(raw, 'text/html')
  let text = ''

  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      text += node.nodeValue ?? ''
      return
    }
    if (node.nodeType !== 1) return
    const tag = (node as Element).tagName.toLowerCase()
    if (OMIT.has(tag)) return
    const block = BLOCKS.has(tag)
    if (block && preserveParagraphs && text && !text.endsWith('\n')) text += '\n\n'
    if (tag === 'br') text += '\n'
    else for (const child of node.childNodes) visit(child)
    if (block && preserveParagraphs && !text.endsWith('\n')) text += '\n\n'
  }

  for (const child of doc.body.childNodes) visit(child)
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
