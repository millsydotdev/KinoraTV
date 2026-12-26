import { describe, expect, it } from 'vitest'
import { hasDuplicateJsonKeys } from './jsonKeys'

describe('duplicate JSON member names', () => {
  it.each([
    '{"id":1,"id":2}',
    String.raw`[{"isKids":false,"isKi\u0064s":true}]`,
    String.raw`{"rows":[{"a\"b":1,"a\u0022b" :2}]}`,
    '{"id":1,"nested":{"id":2},"id":3}',
    '{"":0,"":1}',
  ])('detects two decoded names in the same object (%s)', raw => {
    expect(hasDuplicateJsonKeys(raw)).toBe(true)
  })

  it.each([
    '[{"id":1},{"id":2}]',
    '{"id":1,"nested":{"id":2}}',
    String.raw`{"id":"{\"id\":1,\"id\":2}","other":["id","id"]}`,
    '{"name":"Ada","Name":"Ada"}',
  ])('keeps object scopes and string values separate (%s)', raw => {
    expect(hasDuplicateJsonKeys(raw)).toBe(false)
  })
})
