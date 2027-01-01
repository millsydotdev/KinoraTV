import { execFileSync, execSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const REPO_ROOT = resolve(__dirname, '../..')
const PKG_VERSION = (JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string }).version
const GEN_SCRIPT = 'generate-updater-manifest.cjs'
const VERIFY_SCRIPT = 'verify-release-assets.cjs'
const fixtureEnv = { ...process.env, KINORA_TEST_SKIP_CRYPTO_VERIFICATION: '1' }

const tempDirs: string[] = []

// Test the real generator/verifier against isolated, authored release metadata.
// Never relabel the actual development branch or override production validation.
const fixtureRoots = new Map<string, string>()
function releaseScript(dir: string, script: string, channel: 'stable' | 'development' = 'stable'): string {
  let root = fixtureRoots.get(dir)
  if (!root) {
    root = mkdtempSync(join(tmpdir(), 'kinora-release-repo-fixture-'))
    tempDirs.push(root)
    fixtureRoots.set(dir, root)
    const put = (name: string, text: string) => {
      const target = join(root!, name)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, text)
    }
    mkdirSync(join(root, 'scripts'))
    for (const name of [GEN_SCRIPT, VERIFY_SCRIPT, 'release-build-identity.cjs', 'updater-release-notes.cjs', 'android-update-verifier.cjs', 'android-version.cjs', 'VerifyAndroidBundle.java']) {
      copyFileSync(join(REPO_ROOT, 'scripts', name), join(root, 'scripts', name))
    }
    put('package.json', JSON.stringify({ version: PKG_VERSION }))
    put('src-tauri/Cargo.toml', `[package]\nversion = "${PKG_VERSION}"\n`)
    put('src/data/changelog.json', JSON.stringify({
      schemaVersion: 1, product: 'Kinora', releases: [{
        version: PKG_VERSION, releaseDate: '2026-12-01', channel,
        title: 'Authored release fixture', summary: 'Reviewed test-only metadata.',
        entries: [{ id: 'fixture', category: 'Bug Fixes', title: 'Fixture detail', description: 'Authored fixture change.', details: 'Verified fixture details.', audience: 'user' }],
      }],
    }))
    put(`docs/release/release-notes-v${PKG_VERSION}.md`, '# Authored release fixture\n')
    // The generator reads committed Git provenance from its own folder.
    // Use a real local fixture commit, not the live repo or a fabricated SHA.
    const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd: root, env: gitEnv, stdio: 'ignore' })
    git('init', '--quiet')
    git('add', '.')
    git('-c', 'user.name=Release Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Authored release fixture')
  }
  return join(root, 'scripts', script)
}


function makeValidMinisignBase64(label: string): string {
  const payload = [
    `untrusted comment: signature from minisign secret key (${label})`,
    'RWT5bX9vQk1pbm1zaWduVGVzdFNpZ25hdHVyZUFCRUNERUZHSElKS0xNTk9QUVJTVFVWV1hZWjAxMjM0NTY3ODk=',
    `trusted comment: timestamp:1795651200\tfile:${label}`,
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
  ].join('\n')
  return Buffer.from(payload, 'utf8').toString('base64')
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

// Stream large genuine debug APK/AAB fixtures instead of buffering them in Vitest.
function sha256File(file: string): string {
  const hash = createHash('sha256')
  const fd = openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(64 * 1024)
    let count: number
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count))
  } finally { closeSync(fd) }
  return hash.digest('hex')
}

function buildReleaseFixture(version = PKG_VERSION): string {
  const dir = mkdtempSync(join(tmpdir(), 'kinora-release-fixture-'))
  tempDirs.push(dir)

  const bundles = [
    `Kinora_${version}_amd64.AppImage`,
    `Kinora_${version}_amd64.deb`,
    `Kinora-${version}-1.x86_64.rpm`,
    `Kinora_${version}_x64-setup.exe`,
    `Kinora_${version}_x64_en-US.msi`,
    `Kinora_${version}_aarch64.app.tar.gz`,
    `Kinora_${version}_x64.app.tar.gz`,
  ]
  const signedBundles = new Set([
    `Kinora_${version}_amd64.AppImage`,
    `Kinora_${version}_x64-setup.exe`,
    `Kinora_${version}_aarch64.app.tar.gz`,
    `Kinora_${version}_x64.app.tar.gz`,
  ])

  const checksumLines: string[] = []
  for (const name of bundles) {
    const data = Buffer.from(`KINORA-FIXTURE-BINARY:${name}:${version}`, 'utf8')
    writeFileSync(join(dir, name), data)
    checksumLines.push(`${sha256(data)}  ${name}`)
    if (signedBundles.has(name)) {
      const sigName = `${name}.sig`
      const sigBuf = Buffer.from(makeValidMinisignBase64(name), 'utf8')
      writeFileSync(join(dir, sigName), sigBuf)
      checksumLines.push(`${sha256(sigBuf)}  ${sigName}`)
    }
  }

  const sbom = Buffer.from(JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.5', components: [{ name: 'kinora', version }] }))
  writeFileSync(join(dir, 'kinora-sbom.json'), sbom)
  checksumLines.push(`${sha256(sbom)}  kinora-sbom.json`)
  writeFileSync(join(dir, 'SHA256SUMS.txt'), `${checksumLines.join('\n')}\n`, 'utf8')

  return dir
}

afterEach(() => {
  fixtureRoots.clear()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Release manifest generation and asset verification scripts', () => {
  it('generates an SBOM from exact lockfile versions and transitive dependency edges', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kinora-sbom-fixture-'))
    tempDirs.push(dir)
    const pkg = { name: 'fixture-app', version: '1.0.0', dependencies: { direct: '^1.0.0' } }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({
      name: pkg.name,
      version: pkg.version,
      lockfileVersion: 3,
      requires: true,
      packages: {
        '': { name: pkg.name, version: pkg.version, dependencies: pkg.dependencies },
        'node_modules/direct': {
          version: '1.2.3',
          resolved: 'https://registry.npmjs.org/direct/-/direct-1.2.3.tgz',
          integrity: 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
          dependencies: { transitive: '^2.0.0' },
        },
        'node_modules/transitive': {
          version: '2.4.5',
          resolved: 'https://registry.npmjs.org/transitive/-/transitive-2.4.5.tgz',
          integrity: 'sha512-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB==',
        },
      },
    }))

    const sbom = JSON.parse(execSync('npm sbom --package-lock-only --sbom-format cyclonedx', {
      cwd: dir,
      encoding: 'utf8',
    })) as {
      bomFormat: string
      components: Array<{ name: string; version: string }>
      dependencies: Array<{ ref: string; dependsOn: string[] }>
    }
    expect(sbom.bomFormat).toBe('CycloneDX')
    expect(sbom.components.map(({ name, version }) => `${name}@${version}`)).toEqual(['direct@1.2.3', 'transitive@2.4.5'])
    expect(sbom.dependencies).toEqual([
      { ref: 'fixture-app@1.0.0', dependsOn: ['direct@1.2.3'] },
      { ref: 'direct@1.2.3', dependsOn: ['transitive@2.4.5'] },
      { ref: 'transitive@2.4.5', dependsOn: [] },
    ])
  })

  it('generates and verifies a complete 4-platform signed release bundle', () => {
    const dir = buildReleaseFixture(PKG_VERSION)

    const genOut = execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
    expect(genOut).toContain('latest.json')
    expect(genOut).toContain('"linux-x86_64"')
    expect(genOut).toContain('"darwin-aarch64"')

    const manifest = JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8')) as {
      version: string
      build_commit?: string
      build_timestamp?: number
    }
    expect(manifest.version).toBe(PKG_VERSION)
    expect(genOut).toContain('Verified fixture details.')
    expect(manifest.build_commit).toMatch(/^[0-9a-f]{7,40}$/)
    expect(typeof manifest.build_timestamp).toBe('number')
    expect(manifest.build_timestamp).toBeGreaterThan(1_700_000_000)

    const verifyOut = execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: fixtureEnv,
    })
    expect(verifyOut).toContain('[RELEASE VERIFY OK]')
    expect(verifyOut).toContain(`v${PKG_VERSION}`)
  })

  it('rejects a bundle with a tampered SHA256SUMS.txt entry', () => {
    const dir = buildReleaseFixture(PKG_VERSION)
    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir], { cwd: REPO_ROOT })

    // Tamper with AppImage bytes after checksum generation
    writeFileSync(join(dir, `Kinora_${PKG_VERSION}_amd64.AppImage`), Buffer.from('TAMPERED-BYTES', 'utf8'))

    let failed = false
    let stderr = ''
    try {
      execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir], { cwd: REPO_ROOT, encoding: 'utf8', env: fixtureEnv })
    } catch (err) {
      failed = true
      stderr = (err as { stderr?: string }).stderr ?? ''
    }
    expect(failed).toBe(true)
    expect(stderr).toContain('SHA-256 mismatch')
  })

  it('rejects a bundle containing a duplicate unprefixed Kinora.app.tar.gz archive', () => {
    const dir = buildReleaseFixture(PKG_VERSION)
    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir], { cwd: REPO_ROOT })
    writeFileSync(join(dir, 'Kinora.app.tar.gz'), Buffer.from('duplicate', 'utf8'))

    let failed = false
    let stderr = ''
    try {
      execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir], { cwd: REPO_ROOT, encoding: 'utf8', env: fixtureEnv })
    } catch (err) {
      failed = true
      stderr = (err as { stderr?: string }).stderr ?? ''
    }
    expect(failed).toBe(true)
    expect(stderr).toContain('Unprefixed Kinora.app.tar.gz')
  })

  it('rejects a bundle when a required platform artifact is missing', () => {
    const dir = buildReleaseFixture(PKG_VERSION)
    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir], { cwd: REPO_ROOT })
    rmSync(join(dir, `Kinora_${PKG_VERSION}_x64-setup.exe`))

    let failed = false
    let stderr = ''
    try {
      execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir], { cwd: REPO_ROOT, encoding: 'utf8', env: fixtureEnv })
    } catch (err) {
      failed = true
      stderr = (err as { stderr?: string }).stderr ?? ''
    }
    expect(failed).toBe(true)
    expect(stderr).toContain('windows-x86_64')
  })

  it('rejects a bundle with an invalid or corrupted Minisign signature payload', () => {
    const dir = buildReleaseFixture(PKG_VERSION)
    writeFileSync(join(dir, `Kinora_${PKG_VERSION}_amd64.AppImage.sig`), 'not-a-valid-minisign-signature', 'utf8')

    let failed = false
    let stderr = ''
    try {
      execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir], { cwd: REPO_ROOT, encoding: 'utf8' })
    } catch (err) {
      failed = true
      stderr = (err as { stderr?: string }).stderr ?? ''
    }
    expect(failed).toBe(true)
    expect(stderr).toContain('Minisign')
  })

  it.each([
    ['cross-platform swap', /asset does not match/],
    ['architecture swap', /asset does not match/],
    ['duplicate platform asset', /more than one platform/],
    ['unverified platform', /unsupported platform/],
  ] as const)('refuses %s even when each file and its matching signature remain intact', (kind, expected) => {
    const dir = buildReleaseFixture(PKG_VERSION)
    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir], { cwd: REPO_ROOT })
    const file = join(dir, 'latest.json')
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    const platforms = manifest.platforms
    if (kind === 'cross-platform swap') {
      const linux = platforms['linux-x86_64']
      platforms['linux-x86_64'] = platforms['windows-x86_64']
      platforms['windows-x86_64'] = linux
    } else if (kind === 'architecture swap') {
      const arm = platforms['darwin-aarch64']
      platforms['darwin-aarch64'] = platforms['darwin-x86_64']
      platforms['darwin-x86_64'] = arm
    } else if (kind === 'duplicate platform asset') {
      platforms['darwin-x86_64'] = platforms['darwin-aarch64']
    } else {
      platforms['unknown-device'] = platforms['windows-x86_64']
    }
    writeFileSync(file, JSON.stringify(manifest))
    const result = spawnSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir],
      { cwd: REPO_ROOT, encoding: 'utf8', env: fixtureEnv })
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(expected)
    expect(result.stderr).not.toMatch(/SHA-256 mismatch|does not match .* on disk/)
  })

  it('uses the same compact ARM architecture marker as the generator', () => {
    const dir = buildReleaseFixture()
    const name = 'KinoraArm64.AppImage'
    const sums = join(dir, 'SHA256SUMS.txt')
    const data = Buffer.from('authored ARM64 test file')
    const signature = Buffer.from(makeValidMinisignBase64(name))
    writeFileSync(join(dir, name), data)
    writeFileSync(join(dir, name + '.sig'), signature)
    writeFileSync(sums, readFileSync(sums, 'utf8') + `${sha256(data)}  ${name}\n${sha256(signature)}  ${name}.sig\n`)
    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir])
    const file = join(dir, 'latest.json')
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    expect(manifest.platforms['linux-aarch64'].url).toContain(name)
    const verify = () => spawnSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir],
      { cwd: REPO_ROOT, encoding: 'utf8', env: fixtureEnv })
    expect(verify().status).toBe(0)
    manifest.platforms['linux-x86_64'] = manifest.platforms['linux-aarch64']
    delete manifest.platforms['linux-aarch64']
    writeFileSync(file, JSON.stringify(manifest))
    const swapped = verify()
    expect(swapped.status).toBe(1)
    expect(swapped.stderr).toContain('asset does not match')
  })

  it('rejects updater asset URLs that escape the release directory', () => {
    const dir = buildReleaseFixture(PKG_VERSION)
    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir], { cwd: REPO_ROOT })
    const manifestPath = join(dir, 'latest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { platforms: Record<string, { url: string }> }
    manifest.platforms['linux-x86_64']!.url = `https://github.com/millsydotdev/KinoraTV/releases/download/v${PKG_VERSION}/../SHA256SUMS.txt`
    writeFileSync(manifestPath, JSON.stringify(manifest))

    let stderr = ''
    try {
      execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: fixtureEnv,
      })
    } catch (err) {
      stderr = (err as { stderr?: string }).stderr ?? ''
    }
    expect(stderr).toContain('invalid filename')
  })

  it('includes signed Android KinoraTV and Kinora Remote APKs with verified SHA-256 hashes when present', () => {
    const dir = buildReleaseFixture(PKG_VERSION)
    const tvApk = `KinoraTV_${PKG_VERSION}_android-universal.apk`
    const remoteApk = `KinoraRemote_${PKG_VERSION}_android.apk`
    const tvBytes = Buffer.from(`ANDROID-TV-APK:${PKG_VERSION}`, 'utf8')
    const remoteBytes = Buffer.from(`ANDROID-REMOTE-APK:${PKG_VERSION}`, 'utf8')
    writeFileSync(join(dir, tvApk), tvBytes)
    writeFileSync(join(dir, remoteApk), remoteBytes)
    const existingSums = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8')
    writeFileSync(
      join(dir, 'SHA256SUMS.txt'),
      `${existingSums}${sha256(tvBytes)}  ${tvApk}\n${sha256(remoteBytes)}  ${remoteApk}\n`,
      'utf8',
    )

    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir], { cwd: REPO_ROOT })
    const manifest = JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8')) as {
      release_url?: string
      android?: Record<string, { url: string; sha256: string }>
    }
    expect(manifest.release_url).toBe(`https://github.com/millsydotdev/KinoraTV/releases/tag/v${PKG_VERSION}`)
    expect(manifest.android?.['kinora-tv']).toEqual({
      url: `https://github.com/millsydotdev/KinoraTV/releases/download/v${PKG_VERSION}/${tvApk}`,
      sha256: sha256(tvBytes),
    })
    expect(manifest.android?.['kinora-remote']).toEqual({
      url: `https://github.com/millsydotdev/KinoraTV/releases/download/v${PKG_VERSION}/${remoteApk}`,
      sha256: sha256(remoteBytes),
    })

    const verifyOut = execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: fixtureEnv,
    })
    expect(verifyOut).toContain('[RELEASE VERIFY OK]')

    // Tampering with Android APK sha256 in latest.json must fail verification
    manifest.android!['kinora-remote']!.sha256 = '0'.repeat(64)
    writeFileSync(join(dir, 'latest.json'), JSON.stringify(manifest))
    let failed = false
    let stderr = ''
    try {
      execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: fixtureEnv,
      })
    } catch (err) {
      failed = true
      stderr = (err as { stderr?: string }).stderr ?? ''
    }
    expect(failed).toBe(true)
    expect(stderr).toContain('Android entry "kinora-remote" SHA-256 mismatch')
  })

  it('verifies six desktop metadata fixtures and rejects authored Android bytes under the strict release gate; genuine SDK fixtures verify when explicitly supplied', () => {
    const dir = buildReleaseFixture(PKG_VERSION)
    const extraSigned = [
      `Kinora_${PKG_VERSION}_aarch64.AppImage`,
      `Kinora_${PKG_VERSION}_arm64-setup.exe`,
    ]
    const extraLines: string[] = []
    for (const name of extraSigned) {
      const bytes = Buffer.from(`ARM64-BINARY:${name}:${PKG_VERSION}`, 'utf8')
      const sigBytes = Buffer.from(makeValidMinisignBase64(name), 'utf8')
      writeFileSync(join(dir, name), bytes)
      writeFileSync(join(dir, `${name}.sig`), sigBytes)
      extraLines.push(`${sha256(bytes)}  ${name}`)
      extraLines.push(`${sha256(sigBytes)}  ${name}.sig`)
    }
    const tvApk = `KinoraTV_${PKG_VERSION}_android-universal.apk`
    const remoteApk = `KinoraRemote_${PKG_VERSION}_android.apk`
    const tvBytes = Buffer.from(`ANDROID-TV-APK:${PKG_VERSION}`, 'utf8')
    const remoteBytes = Buffer.from(`ANDROID-REMOTE-APK:${PKG_VERSION}`, 'utf8')
    writeFileSync(join(dir, tvApk), tvBytes)
    writeFileSync(join(dir, remoteApk), remoteBytes)
    extraLines.push(`${sha256(tvBytes)}  ${tvApk}`)
    extraLines.push(`${sha256(remoteBytes)}  ${remoteApk}`)
    const existingSums = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8')
    writeFileSync(join(dir, 'SHA256SUMS.txt'), `${existingSums}${extraLines.join('\n')}\n`, 'utf8')

    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir, '--require-arm64', '--require-android'], { cwd: REPO_ROOT })
    const manifest = JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8')) as {
      platforms: Record<string, { url: string; signature: string }>
    }
    expect(Object.keys(manifest.platforms).sort()).toEqual([
      'darwin-aarch64',
      'darwin-x86_64',
      'linux-aarch64',
      'linux-x86_64',
      'windows-aarch64',
      'windows-x86_64',
    ])
    expect(manifest.platforms['linux-aarch64']?.url).toContain('_aarch64.AppImage')
    expect(manifest.platforms['windows-aarch64']?.url).toContain('_arm64-setup.exe')

    // The authored desktop/Android byte fixtures exercise manifest identity,
    // paths and checksums, never genuine Android package/signature verification.
    const verifyOut = execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir, '--require-arm64'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: fixtureEnv,
    })
    expect(verifyOut).toContain('[RELEASE VERIFY OK]')
    const runStrict = () => execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir, '--require-arm64', '--require-android'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: fixtureEnv,
    })
    let strictError = ''
    try { runStrict() } catch (error) { strictError = String((error as { stderr?: string }).stderr ?? '') }
    expect(strictError).toContain('Android signed release gate tv:')
    expect(strictError).toContain('Android signed release gate remote:')

    // The dedicated hosted Android job supplies actual current direct APKs,
    // store AABs and real sidecars signed by those disposable debug identities.
    // The production strict verifier is unchanged; the synthetic desktop
    // fixtures retain only their existing test-only Minisign bypass. This
    // does not establish a production release signer or device upgrade.
    const genuineDir = process.env.KINORA_TEST_ANDROID_ARTIFACTS
    if (genuineDir !== undefined) {
      expect(genuineDir).not.toBe('')
      const androidFiles = [
        tvApk, remoteApk,
        `KinoraTV_${PKG_VERSION}_android-universal.aab`, `KinoraRemote_${PKG_VERSION}_android.aab`,
        'KinoraTV_android-update.sig', 'KinoraRemote_android-update.sig',
      ]
      const sums = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8').trimEnd().split('\n')
        .filter(line => !line.endsWith(`  ${tvApk}`) && !line.endsWith(`  ${remoteApk}`))
      for (const name of androidFiles) {
        const target = join(dir, name)
        copyFileSync(join(genuineDir, name), target)
        sums.push(`${sha256File(target)}  ${name}`)
      }
      writeFileSync(join(dir, 'SHA256SUMS.txt'), sums.join('\n') + '\n')
      execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir, '--require-arm64', '--require-android'], { cwd: REPO_ROOT })
      const genuineOut = runStrict()
      expect(genuineOut).toContain('Verified signed direct Android sidecar, APK and store AAB: io.github.millsydotdev.kinora ' + PKG_VERSION)
      expect(genuineOut).toContain('Verified signed direct Android sidecar, APK and store AAB: io.github.millsydotdev.kinora.remote ' + PKG_VERSION)
      expect(genuineOut).toContain('[RELEASE VERIFY OK]')
    }
  }, 360_000)

  it.each([{args: []}, {args: ['--tag', 'staging-latest']}])('refuses development manifest publication even with complete signed fixture assets ($args)', ({args}) => {
    const dir = buildReleaseFixture(PKG_VERSION)
    const script = releaseScript(dir, GEN_SCRIPT, 'development')
    let stderr = ''
    try {
      execFileSync(process.execPath, [script, '--dist-dir', dir, ...args], { cwd: REPO_ROOT, encoding: 'utf8' })
    } catch (err) {
      stderr = (err as { stderr?: string }).stderr ?? ''
    }
    expect(stderr).toContain('exact reviewed non-development release')
    expect(() => readFileSync(join(dir, 'latest.json'))).toThrow()
  })

  it('rejects a release manifest with substituted notes', () => {
    const dir = buildReleaseFixture(PKG_VERSION)
    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir], { cwd: REPO_ROOT })
    const manifestPath = join(dir, 'latest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.notes = 'Plausible but unreviewed release claims.'
    writeFileSync(manifestPath, JSON.stringify(manifest))
    let stderr = ''
    try {
      execFileSync(process.execPath, [releaseScript(dir, VERIFY_SCRIPT), '--dir', dir], { cwd: REPO_ROOT, encoding: 'utf8', env: fixtureEnv })
    } catch (err) {
      stderr = (err as { stderr?: string }).stderr ?? ''
    }
    expect(stderr).toContain('notes do not match the reviewed')
  })

  it('supports --tag staging-latest for staging updater manifest generation', () => {
    const dir = buildReleaseFixture(PKG_VERSION)
    execFileSync(process.execPath, [releaseScript(dir, GEN_SCRIPT), '--dist-dir', dir, '--tag', 'staging-latest'], { cwd: REPO_ROOT })
    const manifest = JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8')) as {
      release_url?: string
      platforms: Record<string, { url: string; signature: string }>
    }
    expect(manifest.release_url).toBe('https://github.com/millsydotdev/KinoraTV/releases/tag/staging-latest')
    expect(manifest.platforms['linux-x86_64']?.url).toContain('/releases/download/staging-latest/')
    expect(manifest.platforms['windows-x86_64']?.url).toContain('/releases/download/staging-latest/')
  })
})
