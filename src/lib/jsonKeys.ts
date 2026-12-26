// JSON.parse silently accepts duplicate object keys. Refuse ambiguous raw
// revisions rather than collapsing an earlier value during a later write.
export function hasDuplicateJsonKeys(raw: string): boolean {
  const stack: (Set<string> | null)[] = []
  for (const token of raw.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]:,]/gs)) {
    const value = token[0]
    if (value === '{') stack.push(new Set())
    else if (value === '[') stack.push(null)
    else if (value === '}' || value === ']') stack.pop()
    else if (value.startsWith('"')) {
      let next = token.index! + value.length
      while (next < raw.length && /\s/.test(raw[next]!)) next += 1
      if (raw[next] !== ':') continue
      const keys = stack[stack.length - 1]
      const key = JSON.parse(value) as string
      if (!keys || keys.has(key)) return true
      keys.add(key)
    }
  }
  return false
}
