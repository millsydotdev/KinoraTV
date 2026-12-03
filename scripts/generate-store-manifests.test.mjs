import { describe, expect, it } from 'vitest'
import {
  renderDesktopFile,
  renderFlathubJson,
  renderFlatpakManifest,
  renderMetainfoXml,
  renderPkgbuild,
  renderSrcinfo,
} from './generate-store-manifests.mjs'

const SAMPLE_OPTS = {
  version: '0.6.2',
  pkgrel: '1',
  repo: 'millsydotdev/KinoraTV',
  debSha256: 'a'.repeat(64),
  licenseSha256: 'b'.repeat(64),
  gnomeRuntime: '51',
  maintainer: 'millsydotdev <231802394+millsydotdev@users.noreply.github.com>',
}

describe('generate-store-manifests', () => {
  it('renders valid AUR PKGBUILD and .SRCINFO with MIT license and verified checksums', () => {
    const pkgbuild = renderPkgbuild(SAMPLE_OPTS)
    const srcinfo = renderSrcinfo(SAMPLE_OPTS)

    expect(pkgbuild).toContain('pkgname=kinora-bin')
    expect(pkgbuild).toContain("license=('MIT')")
    expect(pkgbuild).toContain(`'${SAMPLE_OPTS.debSha256}'`)
    expect(pkgbuild).toContain(`'${SAMPLE_OPTS.licenseSha256}'`)
    expect(pkgbuild).not.toContain('\u2014')

    expect(srcinfo).toContain('pkgbase = kinora-bin')
    expect(srcinfo).toContain('\tlicense = MIT')
    expect(srcinfo).toContain(`Kinora_0.6.2_amd64.deb`)
    expect(srcinfo).toContain(`\tsha256sums_x86_64 = ${SAMPLE_OPTS.debSha256}`)
    expect(srcinfo).not.toContain('\u2014')
  })

  it('renders valid Flathub manifest, desktop file, flathub.json, and AppStream XML', () => {
    const manifest = renderFlatpakManifest(SAMPLE_OPTS)
    const desktop = renderDesktopFile()
    const flathubJson = JSON.parse(renderFlathubJson())
    const metainfo = renderMetainfoXml({
      repo: SAMPLE_OPTS.repo,
      releases: [
        {
          version: '0.6.2',
          releaseDate: '2026-12-01',
          summary: 'Release & polish <test>',
          entries: [
            { title: 'Feature A', description: 'Supports A & B', audience: 'user' },
            { title: 'Internal', description: 'Hidden dev note', audience: 'developer' },
          ],
        },
      ],
    })

    expect(manifest).toContain('app-id: io.github.millsydotdev.kinora')
    expect(manifest).toContain('--socket=fallback-x11')
    expect(manifest).not.toContain('--socket=x11\n')
    expect(manifest).toContain('x-checker-data:')
    expect(manifest).not.toContain('\u2014')

    expect(desktop).toContain('Icon=io.github.millsydotdev.kinora')
    expect(flathubJson).toEqual({ 'only-arches': ['x86_64'] })

    expect(metainfo).toContain('<id>io.github.millsydotdev.kinora</id>')
    expect(metainfo).toContain('<project_license>MIT</project_license>')
    expect(metainfo).toContain('Release &amp; polish &lt;test&gt;')
    expect(metainfo).toContain('Feature A: Supports A &amp; B')
    expect(metainfo).not.toContain('Hidden dev note')
    expect(metainfo).not.toContain('\u2014')
  })
})
