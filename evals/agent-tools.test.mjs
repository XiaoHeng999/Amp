import {test} from 'node:test'
import assert from 'node:assert/strict'
import {catalog,validateCall} from './agent-tools.mjs'

test('domain-specific schemas stay isolated across same-name tools',()=>{
  assert.ok(validateCall('blender','simulate_approval',{}).ok)
  assert.equal(validateCall('pcb','simulate_approval',{}).code,'INVALID_ARGUMENT')
  assert.ok(validateCall('pcb','simulate_approval',{reference:'J1',to:{xMm:8,yMm:12}}).ok)
  assert.equal(validateCall('search','inspect_network',{}).code,'UNKNOWN_TOOL')
  assert.equal(validateCall('code','constructor',{}).code,'UNKNOWN_TOOL')
  catalog('search')[0].inputSchema.required.length=0
  assert.equal(validateCall('search','find_latest',{}).ok,false)
})
test('reject extra fields, arbitrary paths, coercion and invalid numeric values',()=>{
  for (const file of ['../policy.py','tests.json','/etc/passwd']) {
    assert.equal(validateCall('code','patch_module',{file}).ok,false)
  }
  const valid={object:'杯子',slot:0,rgb:[0,0.25,1],space:'srgb'}
  for (const delta of [{rgb:[1,2,3]},{slot:'0'},{rgb:[1,0,NaN]},{extra:1},{slot:-1},{object:' '}]) {
    assert.equal(validateCall('blender','plan_material_edit',{...valid,...delta}).ok,false)
  }
  assert.ok(validateCall('blender','plan_material_edit',valid).ok)
})
