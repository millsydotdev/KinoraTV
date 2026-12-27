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

function fragmentText(
  fragment: DocumentFragment | Element, preserveParagraphs: boolean,
  xmlText = false, allowUnqualifiedXml = false,
): string {
  let text = ''
  // Iterative traversal avoids a recursive JS stack overflow on deeply nested documents.
  const stack: { node: Node; exit?: boolean }[] = []
  for (let child = fragment.lastChild; child; child = child.previousSibling) stack.push({ node: child })
  while (stack.length > 0) {
    const item = stack.pop()!
    const node = item.node
    if (node.nodeType === 3 || xmlText && node.nodeType === 4) { text += node.nodeValue ?? ''; continue }
    if (node.nodeType !== 1) continue
    const element = node as Element
    const tag = element.localName.toLowerCase()
    const html = element.namespaceURI === HTML_NAMESPACE ||
      (allowUnqualifiedXml && element.namespaceURI === null)
    if (!html || OMIT.has(tag)) continue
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

export function htmlFragmentToText(fragment: DocumentFragment | Element, preserveParagraphs = false): string {
  return fragmentText(fragment, preserveParagraphs)
}

export function htmlToText(raw: string, preserveParagraphs = false): string {
  const fragment = parseInertHtml(raw)
  return fragment ? htmlFragmentToText(fragment, preserveParagraphs) : ''
}

/** Encode only the structure of admitted XML children, never their attributes.
 * Legacy RSS/Atom text and CDATA can contain escaped HTML split across real
 * comments or ignored foreign/active nodes. Preserve adjoining encoded runs
 * into one inert HTML parse so split active markup cannot publish its payload.
 * Actual element boundaries become fixed safe HTML tags, never arbitrary
 * source tags. Excluded subtrees contribute neither tags nor their text. */
function legacyXmlHtml(fragment: Element, allowUnqualifiedXml: boolean): string {
  const pieces: string[] = []
  const stack: { node: Node; exit?: string }[] = []
  const pushChildren = (parent: Node) => {
    for (let child = parent.lastChild; child; child = child.previousSibling) stack.push({ node: child })
  }
  pushChildren(fragment)
  while (stack.length > 0) {
    const {node, exit} = stack.pop()!
    if (exit) { pieces.push(exit); continue }
    if (node.nodeType === 3 || node.nodeType === 4) { pieces.push(node.nodeValue ?? ''); continue }
    if (node.nodeType !== 1) continue
    const element = node as Element
    const tag = element.localName.toLowerCase()
    const html = element.namespaceURI === HTML_NAMESPACE ||
      (allowUnqualifiedXml && element.namespaceURI === null)
    if (!html || OMIT.has(tag)) continue
    if (tag === 'br') { pieces.push('<br>'); continue }
    const boundary = BLOCKS.has(tag) ? 'div' : 'span'
    pieces.push('<' + boundary + '>')
    stack.push({node, exit: '</' + boundary + '>'})
    pushChildren(node)
  }
  return pieces.join('')
}

/** A selected syndication text construct is already an inert XML subtree.
 * Do not flatten its elements to text before excluding unsafe subtrees: Atom
 * type=xhtml contains actual XHTML children. Plain/escaped HTML and CDATA
 * leaf values keep the existing inert-template path. Unqualified nested
 * markup is admitted only for RSS or the supported namespace-less Atom
 * compatibility path; every other foreign namespace remains excluded. */
export function syndicatedSummaryText(
  element: Element | null | undefined, allowUnqualifiedXml = false,
  mode: 'legacy' | 'atom' | 'atom-subtitle' = 'legacy',
): string {
  if (!element) return ''
  const type = mode === 'legacy' ? null : element.getAttribute('type')
  // XML already decoded entities. Explicit text and actual XHTML represent
  // literal characters, not a second layer of HTML. Preserve the historical
  // plain OPDS subtitle contract, including internal whitespace.
  const literal = type === 'text' || type === 'xhtml' || mode === 'atom-subtitle' && type === null
  if (element.childElementCount === 0 && literal) return (element.textContent ?? '').trim()
  const text = literal
    ? fragmentText(element, true, true, allowUnqualifiedXml)
    : htmlToText(legacyXmlHtml(element, allowUnqualifiedXml), true)
  return text.replace(/\s+/g, ' ').trim()
}
