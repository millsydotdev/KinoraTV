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

describe('Docker server pre-publication vulnerability gate', () => {
  it('scans the loaded and health-tested server image with a pinned blocking local scan before authentication or publishing', () => {
    const workflow = readFileSync('.github/workflows/docker.yml', 'utf8')
    const steps = [...workflow.matchAll(/^      - name: (.+)\n([\s\S]*?)(?=^      - name: |$(?![\s\S]))/gm)]
      .map(([, name, body]) => {
        if (typeof name !== 'string' || typeof body !== 'string') throw new Error('Invalid workflow step match')
        return { name, body }
      })
    const stepAt = (index: number) => {
      const step = steps[index]
      if (!step) throw new Error(`Missing workflow step at index ${index}`)
      return step
    }
    const indexOf = (name: string) => {
      const matching = steps.flatMap((step, index) => step.name === name ? [index] : [])
      expect(matching).toHaveLength(1)
      return matching[0]!
    }
    const built = indexOf('Build and smoke-test Kinora Server image locally before publishing')
    const healthy = indexOf('Verify Kinora Server container startup and /api/info health endpoint')
    const scanned = indexOf('Scan locally verified Kinora Server image for vulnerabilities')
    const login = indexOf('Log in to GitHub Container Registry')
    expect(built).toBeLessThan(healthy)
    expect(healthy).toBeLessThan(scanned)
    expect(scanned).toBeLessThan(login)
    expect(stepAt(built).body).toMatch(/^          target: server$/m)
    expect(stepAt(built).body).toMatch(/^          tags: kinora-server:verify$/m)
    expect(stepAt(built).body).toMatch(/^          load: true$/m)
    expect(stepAt(built).body).toMatch(/^          push: false$/m)
    expect(stepAt(healthy).body).toContain('docker run -d -p 127.0.0.1:5198:5198 kinora-server:verify')
    const scan = stepAt(scanned).body
    expect(scan).toMatch(/^        uses: aquasecurity\/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25(?:\s+#.*)?$/m)
    expect(scan).toMatch(/^          scan-type: image$/m)
    expect(scan).toMatch(/^          image-ref: kinora-server:verify$/m)
    expect(scan).toMatch(/^          TRIVY_IMAGE_SRC: docker$/m)
    expect(scan).toMatch(/^          exit-code: '1'$/m)
    expect(scan).toMatch(/^          severity: 'CRITICAL,HIGH'$/m)
    expect(scan).toMatch(/^          vuln-type: 'os,library'$/m)
    expect(scan).toMatch(/^          ignore-unfixed: true$/m)
    expect(scan).not.toMatch(/^\s+(?:if|continue-on-error|input|scan-ref):/m)
    // No other push-capable build or registry login may precede the gate.
    expect(workflow).not.toMatch(/^    continue-on-error:/m)
    for (const [index, step] of steps.entries()) {
      const privileged = /^        uses: docker\/login-action@/m.test(step.body) ||
        /^        uses: docker\/build-push-action@/m.test(step.body) && !/^          push: false$/m.test(step.body)
      if (privileged) {
        expect(index).toBeGreaterThan(scanned)
        // An explicit status check can bypass the implicit success() gate.
        expect(step.body).not.toMatch(/^        if:.*\b(?:always|failure|cancelled)\s*\(/m)
      }
    }
    expect(scanned).toBeLessThan(indexOf('Build and push Kinora Server image'))
  })
})
