import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gaps,requireGap} from './control-gaps.mjs'

const event={turn:2,category:'argument',tool:'submit_answer',code:'INVALID_ARGUMENT'}
const action=turn=>({turn,request:{name:'submit_answer'},response:{errors:[{instancePath:'/citations/0'}]}})
const row={domain:'search',key:'a',failedTurn:1,history:[{},action(2),action(3)],
  events:[event,{...event,turn:3}],score:{status:'closed'}}
const run={episodes:'e1',dataset:'d',inference:{model:'m'},rows:[row]}
test('rank by distinct affected tasks, retaining repeated calls and run provenance',()=>{
  const report=gaps([run,{...run,episodes:'e2'}])
  const [p]=report.patterns
  assert.equal(p.tasks,1)
  assert.equal(p.failures,2)
  assert.equal(p.first,2)
  assert.equal(p.occurrences,4)
  assert.equal(requireGap(report,'search','submit_answer','INVALID_ARGUMENT','citations'),p.id)
  assert.throws(()=>requireGap(report,'search','submit_answer','INVALID_ARGUMENT','state'),/MISSING_GAP/)
  assert.throws(()=>gaps([run,run]),/INVALID_GAP_INPUT/)
  assert.throws(()=>gaps([run,{...run,episodes:'e2',dataset:'other'}]),/INVALID_GAP_INPUT/)
})
test('count no action separately and exclude infrastructure errors',()=>{
  const empty={...row,history:[{}],events:[],stop:'MODEL_NO_TOOL_CALL'}
  const report=gaps([{...run,rows:[empty,{...empty,key:'b',error:{stage:'inference'}}]}])
  assert.equal(report.runs[0].noAction,1)
  assert.equal(report.runs[0].excluded,1)
  assert.equal(report.patterns[0].category,'no_action')
})
