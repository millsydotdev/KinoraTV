// Post-install checks for the additional parser used when the real operator
// merges its capture. Pre-install inventory checks remain dependency-free.
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildProductionInventory, buildSourceDetails } from './p01-production-inventory.mjs'

test('production detail graph identifies portals, control actions, and the actual native bridge without claiming execution', async () => {
  const inventory = buildProductionInventory()
  const [first, ...rest] = inventory.modules
  await assert.rejects(buildSourceDetails({
    ...inventory, modules: [{ ...first, sourceBlob: '0'.repeat(40) }, ...rest],
  }), /source changed/i)
  const details = await buildSourceDetails(inventory)
  const cast = details.conditional.find(row => row.source === 'src/components/PageHeader.tsx' && row.element === 'CastModal')
  assert.ok(cast?.portal)
  assert.match(cast.condition, /isDlnaCastingEnabled/)
  assert.match(cast.condition, /castOpen/)
  const control = details.controls.find(row => row.source === 'src/screens/Setup.tsx' && row.handler === 'saveAndLeave')
  assert.equal(control.element, 'button')
  assert.ok(control.routes.includes('/setup'))
  assert.ok(details.native.some(row => row.command === 'app_info' && row.owner === 'getAppInfo'))
  assert.ok(details.preferences.some(row => row.key === 'refreshSchedule'))
  const all = [...details.controls, ...details.conditional, ...details.native, ...details.preferences]
  assert.equal(all.length, new Set(all.map(row => row.sourceId)).size)
  for (const row of all) {
    assert.match(row.sourceBlob, /^[0-9a-f]{40}$/)
    assert.ok(row.line > 0 && row.column > 0)
    assert.equal(row.runtimeAcceptance, 'awaiting_acceptance')
  }
})
