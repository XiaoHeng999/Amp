import {test} from 'node:test'
import assert from 'node:assert/strict'
import {searchCase} from './search-gap.mjs'

const report={version:'amp.gaps.v1',patterns:[
  {id:'a',domain:'search',tool:'find_similar',code:'TOOL_UNAVAILABLE',fields:[],hits:[{}]},
  {id:'b',domain:'search',tool:'submit_answer',code:'INVALID_ARGUMENT',fields:['citations'],hits:[{}]}
]}
test('real search validation distinguishes tool and citation failures across answer states',async()=>{
  const states=new Set()
  for (const seed of [93000,93001,93002]) {
    const row=await searchCase(report,seed,'both')
    const [direct,blocked,recover]=row.trials
    assert.deepEqual(blocked.history,recover.history.slice(0,row.failedTurn))
    assert.equal(blocked.score.status,'closed')
    assert.equal(blocked.history.at(-1).response.errors[0].instancePath,'/citations/0')
    assert.equal(recover.score.status,'passed')
    assert.deepEqual(direct.history.at(-1).request,recover.history.at(-1).request)
    states.add(recover.history.at(-1).request.args.state)
  }
  assert.equal(states.size,3)
})
test('only generate faults supported by matching evidence',async()=>{
  const toolOnly={...report,patterns:report.patterns.slice(0,1)}
  await assert.rejects(searchCase(toolOnly,42,'both'),/MISSING_GAP/)
  const row=await searchCase(toolOnly,42,'tool')
  assert.equal(row.failedTurn,1)
  assert.deepEqual(row.patterns,['a'])
})
