import {test} from 'node:test'
import assert from 'node:assert/strict'
import {challenge} from './search-chain.mjs'
import {normalize,validate} from './control-dataset.mjs'

test('preserve search provenance and reject mismatched histories',()=>{
  const row=challenge(90000,2,true)
  const task=normalize('search',row,'dev')
  assert.equal(task.origin.key,row.key)
  assert.equal(task.initial.instruction,row.task.instruction)
  assert.equal(task.trials[1].score.status,'missing_evidence')
  task.trials[2].history[1].request.args.subject='X'
  assert.throws(()=>validate(task),/PREFIX_CHANGED/)
  assert.throws(()=>normalize('search',row,'dev'),/SEARCH_CHANGED/)
})
test('enforce turn budgets, partition names and successful outcomes',()=>{
  const row=challenge(90000,3,true)
  assert.throws(()=>normalize('search',row,'composite'),/INVALID_SPLIT/)
  const task=normalize('search',row,'dev')
  task.trials[0].score.turns++
  assert.throws(()=>validate(task),/BAD_LENGTH/)
  task.trials[0].score.turns--
  task.trials[2].score.status='closed'
  assert.throws(()=>validate(task))
})
