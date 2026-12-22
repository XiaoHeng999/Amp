import test from 'node:test'
import assert from 'node:assert/strict'
import {grade,gradePublic} from './sandbox.mjs'

await test('candidate gets isolated inputs and no inherited credentials or project files',async()=>{
  const result=await grade(`import os
def solve(x):
    return [os.environ.get('HOME'), os.environ.get('DEEPSEEK_API_KEY'),sorted(os.listdir('/job')),x+1]`,
    [[2,[null,null,['candidate.py','inputs.json','main.py'],3]]])
  assert.ok(result.passed)
})

await test('invalid output, runtime exceptions and unexpected writes fail closed', async()=>{
  for(const code of ["print('x')\ndef solve(x): return x", 'def solve(x): raise ValueError("sensitive")',
    'def solve(x): open("/job/new","w"); return x', 'def solve(x): return True']) {
    const result=await grade(code,[[1,1]])
    assert.equal(result.passed,false)
    assert.ok(!result.diagnostic.includes('sensitive'))
  }
})

await test('test isolation, source position counterexample, cancellation and CPU bound',async()=>{
  const source='def solve(x): return [v[0] for v in x]'
  assert.equal((await grade(source,[[[['a',1]],['a']]])).passed,true)
  const failed=await grade(source,[[[['a',1],['b',1]],['b','a']]])
  assert.deepEqual(JSON.parse(failed.diagnostic)[0].sourcePositionsInExpectedOrder,[[1],[0]])
  await assert.rejects(grade(source,[],AbortSignal.abort()))
  assert.equal((await grade('def solve(x):\n while True: pass',[[0,1]])).passed,false)
})

await test('only explicit public grading reports outcomes and invalid runs have no vector',async()=>{
  const source='def solve(x): return x'
  const tests=[[1,1],[2,0],[3,3]]
  const {outcomes,...verdict}=await gradePublic(source,tests)
  assert.deepEqual(outcomes,[true,false,true])
  assert.deepEqual(verdict,await grade(source,tests))
  assert.deepEqual((await gradePublic(source,[[1,1]])).outcomes,[true])
  assert.equal((await gradePublic('def solve(x): raise ValueError()',tests)).outcomes,undefined)
})
