import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('release workflow shell inputs', () => {
  it('passes dispatch and ref values through environment variables', () => {
    const workflow = readFileSync('.github/workflows/release.yml', 'utf8')
    const step = workflow.match(/- name: Validate version, release notes, and publishing eligibility([\s\S]*?)(?=\n      - name:|$)/)?.[1]
    expect(step).toBeDefined()
    const shell = step?.match(/\n        run: \|\n([\s\S]*)/)?.[1]
    expect(shell).toBeDefined()
    expect(shell).not.toMatch(/\$\{\{\s*(?:github\.(?:ref|event_name)|inputs\.)/)
    expect(step).toContain('INPUT_DRY_RUN: ${{ inputs.dry_run }}')
    expect(step).toContain('INPUT_PUBLISH_RELEASE: ${{ inputs.publish_release }}')
  })
})
