// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { badgeSceneRetiredBy, captureBadgeScene, resolveBadgeScene, sameBadgeScene, sceneAncestry, type BadgeSceneLease } from './flowBadgeScene'

it('pins the actual exact source, owner, revision, signal, backing size and bounds', () => {
  const owner = document.createElement('div'), source = document.createElement('canvas')
  const signal = new AbortController().signal
  const lease: BadgeSceneLease = { owner, source, signal, revision: 1,
    bounds: { left: 0, top: 0, width: 300, height: 150 }, isCurrent: () => true }
  const captured = captureBadgeScene(lease)
  expect(sameBadgeScene(captured, captureBadgeScene(lease))).toBe(true)
  expect(sameBadgeScene(captured, captureBadgeScene({ ...lease, revision: 2 }))).toBe(false)
  expect(sameBadgeScene(captured, captureBadgeScene({ ...lease, signal: new AbortController().signal }))).toBe(false)
  expect(sameBadgeScene(captured, captureBadgeScene({ ...lease, bounds: { ...lease.bounds, left: 1 } }))).toBe(false)
  source.width = 301
  expect(sameBadgeScene(captured, captureBadgeScene(lease))).toBe(false)
})

it('actual mutation records expose source and owner marker ABA even when the same DOM identity is restored', () => {
  const owner = document.createElement('div'), source = document.createElement('canvas'), host = document.createElement('span')
  owner.setAttribute('data-kp-flow-badge-scene', '')
  owner.append(source, host); document.body.append(owner)
  const nodes = sceneAncestry(host, source, owner)
  const observer = new MutationObserver(() => {})
  for (const node of nodes) observer.observe(node, { childList: true, attributes: true, attributeOldValue: true,
    attributeFilter: ['data-kp-flow-badge-scene'] })
  try {
    source.remove(); owner.prepend(source)
    expect(source.parentElement).toBe(owner)
    expect(badgeSceneRetiredBy(observer.takeRecords(), nodes)).toBe(true)
    owner.removeAttribute('data-kp-flow-badge-scene')
    owner.setAttribute('data-kp-flow-badge-scene', '')
    expect(host.closest('[data-kp-flow-badge-scene]')).toBe(owner)
    expect(badgeSceneRetiredBy(observer.takeRecords(), nodes)).toBe(true)
    expect(badgeSceneRetiredBy(observer.takeRecords(), nodes)).toBe(false)
  } finally { observer.disconnect(); owner.remove() }
})

it('does not resolve stale, aborted, foreign or layoutless scene registration', () => {
  const owner = document.createElement('div'), source = document.createElement('canvas'), host = document.createElement('span')
  const output = document.createElement('canvas')
  owner.setAttribute('data-kp-flow-badge-scene', ''); host.append(output); owner.append(source, host); document.body.append(owner)
  const controller = new AbortController()
  let current = true
  const lease: BadgeSceneLease = { owner, source, revision: 'one', signal: controller.signal,
    bounds: { left: 0, top: 0, width: 300, height: 150 }, isCurrent: (o, s, r) => current && o === owner && s === source && r === 'one' }
  const captured = captureBadgeScene(lease)
  const resolve = () => resolveBadgeScene(captured, lease, host, output, new DOMRect(20, 20, 64, 22), 6, 8, 26)
  try {
    expect(resolve()).toBeNull() // actual HappyDOM geometry is zero; not a fabricated positive registration
    current = false
    expect(resolve()).toBeNull()
    current = true
    const other = document.createElement('div'); other.setAttribute('data-kp-flow-badge-scene', '')
    owner.append(other); other.append(host)
    expect(resolve()).toBeNull()
    owner.append(host)
    controller.abort()
    expect(controller.signal.aborted).toBe(true)
    expect(resolve()).toBeNull()
  } finally { owner.remove() }
})
