#!/usr/bin/env node
/**
 * Kinora Store Manifest Generator (AUR + Flathub)
 *
 * Deterministically generates:
 *   - packaging/aur/PKGBUILD
 *   - packaging/aur/.SRCINFO
 *   - packaging/flathub/io.github.millsydotdev.kinora.yml
 *   - packaging/flathub/io.github.millsydotdev.kinora.desktop
 *   - packaging/flathub/io.github.millsydotdev.kinora.metainfo.xml
 *   - packaging/flathub/flathub.json
 *
 * Usage:
 *   node scripts/generate-store-manifests.mjs \
 *     --version 0.6.1 \
 *     --deb-sha256 <64-hex> \
 *     --license-sha256 <64-hex> \
 *     [--deb-size <bytes>] \
 *     [--pkgrel 1] \
 *     [--repo millsydotdev/KinoraTV] \
 *     [--out-dir packaging]
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/
const SHA256_RE = /^[0-9a-f]{64}$/i

export function parseArgs(argv) {
  const opts = {
    version: null,
    debSha256: null,
    licenseSha256: null,
    debSize: null,
    pkgrel: '1',
    repo: 'millsydotdev/KinoraTV',
    outDir: path.join(REPO_ROOT, 'packaging'),
    distDir: null,
    gnomeRuntime: '51',
    maintainer: 'millsydotdev <231802394+millsydotdev@users.noreply.github.com>',
  }

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const next = argv[i + 1]
    if (flag === '--version' && next) {
      opts.version = next.replace(/^v/, '')
      i += 1
    } else if (flag === '--deb-sha256' && next) {
      opts.debSha256 = next.toLowerCase()
      i += 1
    } else if (flag === '--license-sha256' && next) {
      opts.licenseSha256 = next.toLowerCase()
      i += 1
    } else if (flag === '--deb-size' && next) {
      opts.debSize = Number.parseInt(next, 10)
      i += 1
    } else if (flag === '--pkgrel' && next) {
      opts.pkgrel = next
      i += 1
    } else if (flag === '--repo' && next) {
      opts.repo = next
      i += 1
    } else if (flag === '--out-dir' && next) {
      opts.outDir = path.resolve(next)
      i += 1
    } else if (flag === '--dist-dir' && next) {
      opts.distDir = path.resolve(next)
      i += 1
    } else if (flag === '--gnome-runtime' && next) {
      opts.gnomeRuntime = next
      i += 1
    } else if (flag === '--maintainer' && next) {
      opts.maintainer = next
      i += 1
    }
  }

  return opts
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex')
}

function xmlEscape(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
    .replaceAll('\u2014', '-')
}

export function renderPkgbuild({ version, pkgrel, repo, debSha256, licenseSha256, maintainer }) {
  const archVer = version.replaceAll('-', '_')
  return `# Maintainer: ${maintainer}
pkgname=kinora-bin
pkgver=${archVer}
_upstreamver=${version}
pkgrel=${pkgrel}
pkgdesc="Desktop media and IPTV platform for live TV, XMLTV guides, movies, series, and local libraries"
arch=('x86_64')
url="https://github.com/${repo}"
license=('MIT')
depends=(
  'gtk3'
  'webkit2gtk-4.1'
  'libayatana-appindicator'
  'librsvg'
  'openssl'
  'libpulse'
  'gst-plugins-good'
  'gst-plugins-bad'
  'gst-libav'
)
provides=('kinora')
conflicts=('kinora')
options=('!strip' '!emptydirs')
source_x86_64=(
  "Kinora_\${_upstreamver}_amd64.deb::https://github.com/${repo}/releases/download/v\${_upstreamver}/Kinora_\${_upstreamver}_amd64.deb"
  "LICENSE-\${_upstreamver}::https://raw.githubusercontent.com/${repo}/v\${_upstreamver}/LICENSE"
)
sha256sums_x86_64=(
  '${debSha256}'
  '${licenseSha256}'
)

package() {
  bsdtar -xf data.tar.* -C "\$pkgdir"
  chmod 755 "\$pkgdir/usr/bin/kinora"
  if [ -f "\$pkgdir/usr/bin/kinora-server" ]; then
    chmod 755 "\$pkgdir/usr/bin/kinora-server"
  fi
  install -Dm644 "LICENSE-\${_upstreamver}" "\$pkgdir/usr/share/licenses/\$pkgname/LICENSE"
}
`
}

export function renderSrcinfo({ version, pkgrel, repo, debSha256, licenseSha256 }) {
  const archVer = version.replaceAll('-', '_')
  return `pkgbase = kinora-bin
\tpkgdesc = Desktop media and IPTV platform for live TV, XMLTV guides, movies, series, and local libraries
\tpkgver = ${archVer}
\tpkgrel = ${pkgrel}
\turl = https://github.com/${repo}
\tarch = x86_64
\tlicense = MIT
\tdepends = gtk3
\tdepends = webkit2gtk-4.1
\tdepends = libayatana-appindicator
\tdepends = librsvg
\tdepends = openssl
\tdepends = libpulse
\tdepends = gst-plugins-good
\tdepends = gst-plugins-bad
\tdepends = gst-libav
\tprovides = kinora
\tconflicts = kinora
\toptions = !strip
\toptions = !emptydirs
\tsource_x86_64 = Kinora_${version}_amd64.deb::https://github.com/${repo}/releases/download/v${version}/Kinora_${version}_amd64.deb
\tsource_x86_64 = LICENSE-${version}::https://raw.githubusercontent.com/${repo}/v${version}/LICENSE
\tsha256sums_x86_64 = ${debSha256}
\tsha256sums_x86_64 = ${licenseSha256}

pkgname = kinora-bin
`
}

export function renderDesktopFile() {
  return `[Desktop Entry]
Name=Kinora
Comment=Live TV, movies, series, and local media platform
Exec=kinora %U
Icon=io.github.millsydotdev.kinora
StartupWMClass=kinora
Terminal=false
Type=Application
Categories=AudioVideo;Video;TV;
Keywords=IPTV;M3U;XMLTV;EPG;Media;Video;Live TV;
`
}

export function renderFlatpakManifest({ version, repo, debSha256, gnomeRuntime }) {
  return `app-id: io.github.millsydotdev.kinora
runtime: org.gnome.Platform
runtime-version: '${gnomeRuntime}'
sdk: org.gnome.Sdk
command: kinora
finish-args:
  - --share=ipc
  - --socket=fallback-x11
  - --socket=wayland
  - --device=dri
  - --share=network
  - --socket=pulseaudio
  - --talk-name=org.freedesktop.Notifications
  - --talk-name=org.freedesktop.ScreenSaver
modules:
  - name: kinora
    buildsystem: simple
    build-commands:
      - ar x Kinora_${version}_amd64.deb
      - tar -xf data.tar.*
      - install -Dm755 usr/bin/kinora /app/bin/kinora
      - |
        if [ -f usr/bin/kinora-server ]; then
          install -Dm755 usr/bin/kinora-server /app/bin/kinora-server
        fi
      - |
        if [ -d usr/lib/Kinora ]; then
          mkdir -p /app/lib/Kinora
          cp -r usr/lib/Kinora/. /app/lib/Kinora/
        fi
      - install -Dm644 usr/share/icons/hicolor/32x32/apps/kinora.png /app/share/icons/hicolor/32x32/apps/io.github.millsydotdev.kinora.png
      - install -Dm644 usr/share/icons/hicolor/128x128/apps/kinora.png /app/share/icons/hicolor/128x128/apps/io.github.millsydotdev.kinora.png
      - install -Dm644 usr/share/icons/hicolor/256x256@2/apps/kinora.png /app/share/icons/hicolor/512x512/apps/io.github.millsydotdev.kinora.png
      - install -Dm644 io.github.millsydotdev.kinora.desktop /app/share/applications/io.github.millsydotdev.kinora.desktop
      - install -Dm644 io.github.millsydotdev.kinora.metainfo.xml /app/share/metainfo/io.github.millsydotdev.kinora.metainfo.xml
    sources:
      - type: file
        only-arches:
          - x86_64
        url: https://github.com/${repo}/releases/download/v${version}/Kinora_${version}_amd64.deb
        sha256: ${debSha256}
        x-checker-data:
          type: json
          url: https://api.github.com/repos/${repo}/releases/latest
          version-query: .tag_name | sub("^v"; "")
          url-query: .assets[] | select(.name | endswith("_amd64.deb")) | .browser_download_url
      - type: file
        path: io.github.millsydotdev.kinora.desktop
      - type: file
        path: io.github.millsydotdev.kinora.metainfo.xml
`
}

export function renderMetainfoXml({ repo, releases }) {
  const releaseXml = releases
    .slice(0, 10)
    .map((rel) => {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(rel.releaseDate || '') ? rel.releaseDate : '2026-12-01'
      const summary = xmlEscape(rel.summary || `Kinora ${rel.version}`)
      const bullets = (rel.entries || [])
        .filter((e) => e.audience !== 'developer')
        .slice(0, 5)
        .map((e) => `          <li>${xmlEscape(e.title)}: ${xmlEscape(e.description)}</li>`)
        .join('\n')
      const ul = bullets ? `\n        <ul>\n${bullets}\n        </ul>` : ''
      return `    <release version="${xmlEscape(rel.version)}" date="${date}">
      <url type="details">https://github.com/${repo}/releases/tag/v${xmlEscape(rel.version)}</url>
      <description>
        <p>${summary}</p>${ul}
      </description>
    </release>`
    })
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<component type="desktop-application">
  <id>io.github.millsydotdev.kinora</id>
  <metadata_license>CC0-1.0</metadata_license>
  <project_license>MIT</project_license>

  <name>Kinora</name>
  <summary>Live TV, movies, series, and local media platform</summary>

  <developer id="io.github.millsydotdev">
    <name>millsydotdev</name>
  </developer>

  <description>
    <p>
      Kinora is a privacy-focused desktop media platform built with React, TypeScript, Rust, and Tauri. Bring your own M3U playlists, XMLTV electronic programme guides, Xtream Codes portals, Jellyfin, Emby, or Plex servers, and local media folders in one native interface.
    </p>
    <p>Key capabilities include:</p>
    <ul>
      <li>Guarded Rust networking with private-network SSRF protection and local encrypted source storage</li>
      <li>Live TV programme guide with XMLTV matching, multi-timezone schedule support, and docked playback</li>
      <li>Cinema player supporting HLS, MPEG-DASH, and direct media through an isolated local stream boundary</li>
      <li>Movies, series, audio, podcasts, books, local DVR recording, and profile-scoped parental controls</li>
    </ul>
    <p>
      Kinora ships with no built-in TV providers, playlists, or third-party channel catalogues.
    </p>
  </description>

  <launchable type="desktop-id">io.github.millsydotdev.kinora.desktop</launchable>

  <url type="homepage">https://github.com/${repo}</url>
  <url type="bugtracker">https://github.com/${repo}/issues</url>
  <url type="vcs-browser">https://github.com/${repo}</url>

  <branding>
    <color type="primary" scheme_preference="light">#dce8ff</color>
    <color type="primary" scheme_preference="dark">#101828</color>
  </branding>

  <categories>
    <category>AudioVideo</category>
    <category>Video</category>
    <category>TV</category>
  </categories>

  <keywords>
    <keyword>IPTV</keyword>
    <keyword>M3U</keyword>
    <keyword>XMLTV</keyword>
    <keyword>EPG</keyword>
    <keyword>Media Player</keyword>
    <keyword>Live TV</keyword>
  </keywords>

  <screenshots>
    <screenshot type="default">
      <caption>Kinora home screen with curated media shelves and quick navigation</caption>
      <image>https://raw.githubusercontent.com/${repo}/main/docs/images/kinora-home.png</image>
    </screenshot>
    <screenshot>
      <caption>Live TV electronic programme guide with category filters and docked player</caption>
      <image>https://raw.githubusercontent.com/${repo}/main/docs/images/screenshots/live-tv-guide.png</image>
    </screenshot>
    <screenshot>
      <caption>Movies catalogue with quality badges and library filtering</caption>
      <image>https://raw.githubusercontent.com/${repo}/main/docs/images/screenshots/movies.png</image>
    </screenshot>
    <screenshot>
      <caption>Sources screen for managing M3U playlists, XMLTV guides, and media servers</caption>
      <image>https://raw.githubusercontent.com/${repo}/main/docs/images/screenshots/sources.png</image>
    </screenshot>
  </screenshots>

  <content_rating type="oars-1.1" />

  <releases>
${releaseXml}
  </releases>
</component>
`
}

export function renderFlathubJson() {
  return JSON.stringify(
    {
      'only-arches': ['x86_64'],
    },
    null,
    2,
  ) + '\n'
}

function main() {
  const opts = parseArgs(process.argv.slice(2))

  if (!opts.version) {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'))
    opts.version = pkg.version
  }

  if (!SEMVER_RE.test(opts.version)) {
    throw new Error(`Invalid SemVer version: ${opts.version}`)
  }

  if (opts.distDir) {
    const debName = `Kinora_${opts.version}_amd64.deb`
    const debPath = path.join(opts.distDir, debName)
    if (!fs.existsSync(debPath)) {
      throw new Error(`Expected Linux .deb package at ${debPath}`)
    }
    if (!opts.debSha256) opts.debSha256 = sha256File(debPath)
    if (!opts.debSize) opts.debSize = fs.statSync(debPath).size
  }

  if (!opts.licenseSha256) {
    const licensePath = path.join(REPO_ROOT, 'LICENSE')
    if (fs.existsSync(licensePath)) {
      opts.licenseSha256 = sha256File(licensePath)
    }
  }

  if (!opts.debSha256 || !SHA256_RE.test(opts.debSha256)) {
    throw new Error(`Valid 64-character hex --deb-sha256 (or --dist-dir) is required; got "${opts.debSha256}"`)
  }
  if (!opts.licenseSha256 || !SHA256_RE.test(opts.licenseSha256)) {
    throw new Error(`Valid 64-character hex --license-sha256 is required; got "${opts.licenseSha256}"`)
  }

  const changelogDb = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'src', 'data', 'changelog.json'), 'utf8'))
  const allReleases = Array.isArray(changelogDb.releases) ? changelogDb.releases : []
  const matchingReleases = allReleases.filter((r) => {
    const idxTarget = allReleases.findIndex((x) => x.version === opts.version)
    if (idxTarget < 0) return true
    return allReleases.indexOf(r) >= idxTarget
  })

  const aurDir = path.join(opts.outDir, 'aur')
  const flathubDir = path.join(opts.outDir, 'flathub')
  fs.mkdirSync(aurDir, { recursive: true })
  fs.mkdirSync(flathubDir, { recursive: true })

  fs.writeFileSync(path.join(aurDir, 'PKGBUILD'), renderPkgbuild(opts))
  fs.writeFileSync(path.join(aurDir, '.SRCINFO'), renderSrcinfo(opts))
  fs.writeFileSync(path.join(flathubDir, 'io.github.millsydotdev.kinora.yml'), renderFlatpakManifest(opts))
  fs.writeFileSync(path.join(flathubDir, 'io.github.millsydotdev.kinora.desktop'), renderDesktopFile())
  fs.writeFileSync(
    path.join(flathubDir, 'io.github.millsydotdev.kinora.metainfo.xml'),
    renderMetainfoXml({ repo: opts.repo, releases: matchingReleases }),
  )
  fs.writeFileSync(path.join(flathubDir, 'flathub.json'), renderFlathubJson())

  console.log(`Generated AUR and Flathub manifests for Kinora v${opts.version} in ${opts.outDir}`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main()
}
