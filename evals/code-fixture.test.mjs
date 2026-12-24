import {test} from 'node:test'
import assert from 'node:assert/strict'
import {canonicalProject,testProject} from './code-fixture.mjs'
import {designRepo} from './repo-recovery.mjs'

test('three defect families reproduce the reference failures in isolated Python runs',()=>{
  for (const seed of [42,43,44]) {
    const d=designRepo(seed)
    assert.deepEqual(testProject(d.broken,d,d.values).filter(r=>!r.passed).map(r=>r.input),d.failures)
    assert.ok(testProject(d.fixed,d,[-1,...d.values,1000]).every(r=>r.passed))
  }
})
test('reject edits outside the fixture grammar before executing anything',()=>{
  const d=designRepo(42)
  for (const file of Object.keys(d.fixed)) {
    assert.throws(()=>canonicalProject({...d.fixed,[file]:d.fixed[file]+'\nprint(1)'},d),/UNSUPPORTED_PATCH/)
  }
  assert.throws(()=>testProject(d.fixed,d,['0']),/INVALID_TESTS/)
  const wrong={...d.fixed,'policy.py':d.fixed['policy.py'].replace('<=','>=')}
  assert.ok(testProject(wrong,d,d.values).some(r=>!r.passed))
})
