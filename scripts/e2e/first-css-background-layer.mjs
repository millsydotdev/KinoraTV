export function firstCssBackgroundLayer(value) {
  let depth = 0
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === '(') depth += 1
    else if (value[index] === ')') depth -= 1
    else if (value[index] === ',' && depth === 0) return value.slice(0, index).trim()
  }
  return value.trim()
}
