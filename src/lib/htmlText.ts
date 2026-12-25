const BLOCKS = new Set(['address', 'article', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul'])
const OMIT = new Set(['head', 'title', 'script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math', 'canvas', 'audio', 'video', 'form', 'select', 'textarea', 'button'])
const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'

/** Parse untrusted HTML only inside inert template content, never a document or live DOM. */
export function parseInertHtml(raw: string): DocumentFragment | null {
  if (typeof document === 'undefined') return null
  const template = document.createElement('template')
  template.innerHTML = raw
  return template.content
}

/** Only accept HTML elements outside excluded active/unsupported subtrees. */
export function isReadableHtmlElement(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.namespaceURI !== HTML_NAMESPACE || OMIT.has(node.localName.toLowerCase())) return false
  }
  return true
}

export function htmlFragmentToText(fragment: DocumentFragment | Element, preserveParagraphs = false): string {
  let text = ''
  // Iterative traversal avoids a recursive JS stack overflow on deeply nested documents.
  const stack: { node: Node; exit?: boolean }[] = []
  for (let child = fragment.lastChild; child; child = child.previousSibling) stack.push({ node: child })
  while (stack.length > 0) {
    const item = stack.pop()!
    const node = item.node
    if (node.nodeType === 3) { text += node.nodeValue ?? ''; continue }
    if (node.nodeType !== 1) continue
    const element = node as Element
    const tag = element.localName.toLowerCase()
    if (element.namespaceURI !== HTML_NAMESPACE || OMIT.has(tag)) continue
    const block = BLOCKS.has(tag)
    if (block && preserveParagraphs && (!item.exit ? Boolean(text) : true) && !text.endsWith('\n')) text += '\n\n'
    if (item.exit) continue
    if (tag === 'br') text += '\n'
    stack.push({ node, exit: true })
    if (tag !== 'br') for (let child = node.lastChild; child; child = child.previousSibling) stack.push({ node: child })
  }
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function htmlToText(raw: string, preserveParagraphs = false): string {
  const fragment = parseInertHtml(raw)
  return fragment ? htmlFragmentToText(fragment, preserveParagraphs) : ''
}
