const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { test } = require('node:test')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const read = (relative) => readFileSync(path.join(root, relative), 'utf8')
const caInput = 'secret-files: runner-ca=/etc/ssl/certs/ca-certificates.crt'

function namedStep(source, name) {
  const start = source.indexOf(`      - name: ${name}\n`)
  assert.notEqual(start, -1, `missing workflow step: ${name}`)
  const next = source.indexOf('\n      - name: ', start + 1)
  return source.slice(start, next === -1 ? source.length : next)
}

function composeService(source, name) {
  const start = source.indexOf(`  ${name}:\n`)
  assert.notEqual(start, -1, `missing Compose service: ${name}`)
  const rest = source.slice(start + 1)
  const next = rest.search(/\n  [a-zA-Z0-9_-]+:\n/)
  return rest.slice(0, next === -1 ? rest.length : next)
}

function dockerStage(source, name) {
  const marker = ` AS ${name}\n`
  const stageStart = source.indexOf(marker)
  assert.notEqual(stageStart, -1, `missing Dockerfile stage: ${name}`)
  const fromStart = source.lastIndexOf('FROM ', stageStart)
  assert.notEqual(fromStart, -1, `missing FROM for Dockerfile stage: ${name}`)
  const next = source.indexOf('\nFROM ', stageStart + marker.length)
  return source.slice(fromStart, next === -1 ? source.length : next)
}

test('all CI Buildx callers supply required runner CA only for targets that require it', () => {
  const ci = read('.github/workflows/ci.yml')
  assert.equal((ci.match(/docker\/build-push-action@/g) || []).length, 3)
  for (const [name, expected] of [
    ['Build Web Development Container', /target: web-dev/],
    ['Build Linux Builder Container', /target: builder/],
    ['Build Mock Fixture Service', /context: \.\/docker\/fixtures/],
  ]) {
    const step = namedStep(ci, name)
    assert.match(step, /uses: docker\/build-push-action@/)
    assert.match(step, expected)
    assert.ok(step.includes(caInput), `${name} must pass the runner CA secret`)
    assert.match(step, /load: true/)
    assert.match(step, /push: false/)
  }
})

test('required Dockerfile secret mounts have matching callers; server needs no runner CA secret', () => {
  const dockerfile = read('Dockerfile')
  const fixtures = read('docker/fixtures/Dockerfile')
  const webDev = dockerStage(dockerfile, 'web-dev')
  assert.match(webDev, /^FROM frontend-base AS web-dev/)
  assert.match(webDev, /RUN --mount=type=secret,id=runner-ca,[^\n]*required=true/)
  assert.match(webDev, /NODE_EXTRA_CA_CERTS=\/run\/secrets\/runner-ca npm ci/)
  assert.match(dockerfile, /FROM ubuntu:26\.04 AS builder[\s\S]*?RUN --mount=type=secret,id=runner-ca,[^\n]*required=true/)
  assert.match(fixtures, /RUN --mount=type=secret,id=runner-ca,[^\n]*required=true/)
  const serverBuild = dockerfile.split('FROM rust:1-bookworm AS server-builder')[1].split('FROM debian:bookworm-slim AS server')[0]
  assert.doesNotMatch(serverBuild, /type=secret,id=runner-ca/)
  const dockerWorkflow = read('.github/workflows/docker.yml')
  assert.equal((dockerWorkflow.match(/docker\/build-push-action@/g) || []).length, 4)
  const serverCaller = namedStep(dockerWorkflow, 'Build and smoke-test Kinora Server image locally before publishing')
  assert.match(serverCaller, /target: server/)
  assert.doesNotMatch(serverCaller, /secret-files:/)
  const fixtureCaller = namedStep(dockerWorkflow, 'Build and push Kinora Fixtures image')
  assert.match(fixtureCaller, /context: \.\/docker\/fixtures/)
  assert.ok(fixtureCaller.includes(caInput))
  const builderCaller = namedStep(dockerWorkflow, 'Build and push Kinora Builder image')
  assert.match(builderCaller, /target: builder/)
  assert.ok(builderCaller.includes(caInput))
  const publishedServerCaller = namedStep(dockerWorkflow, 'Build and push Kinora Server image')
  assert.match(publishedServerCaller, /target: server/)
  assert.doesNotMatch(publishedServerCaller, /secret-files:/)
})

test('Compose passes runner CA for every service whose Dockerfile requires it', () => {
  const compose = read('docker-compose.yml')
  for (const service of ['fixtures', 'web', 'test', 'builder']) {
    assert.match(composeService(compose, service), /secrets:\n\s+- runner-ca/)
  }
  const server = composeService(compose, 'server')
  assert.match(server, /target: server/)
  assert.doesNotMatch(server, /runner-ca/)
})

test('the unsigned Compose desktop builder never receives updater signing secrets', () => {
  const compose = read('docker-compose.yml')
  const builder = composeService(compose, 'builder')
  assert.match(builder, /command: \["npm", "run", "tauri:build", "--", "--no-sign"\]/)
  assert.doesNotMatch(builder, /TAURI_SIGNING_PRIVATE_KEY|TAURI_SIGNING_KEY_PASSWORD/)
})

test('staging workflow adds no unreviewed Buildx caller', () => {
  assert.doesNotMatch(read('.github/workflows/staging.yml'), /docker\/build-push-action@/)
})
