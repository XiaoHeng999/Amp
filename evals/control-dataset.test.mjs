import {fingerprint} from './native-duplicates.mjs'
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

test('reject a purported recovery that silently drops the material failure',()=>{
  const step=(turn,name,code)=>({turn,request:{op:'call',name},response:{code,ok:!code,done:name==='publish_candidate'&&!code}})
  const verify='verify_candidate',publish='publish_candidate'
  const failed=step(1,verify,'GEOMETRY_MISMATCH')
  const trial=(policy,history)=>({policy,history,score:{turns:history.length,status:'passed',published:true,verified:true}})
  const row={id:'b',domain:'blender',split:'composite',source:'a'.repeat(64)}
  const raw={...row,version:'amp.native.control.v1',key:fingerprint(row),failedTurn:1,
    initial:{limit:10,tools:[{name:verify},{name:publish}]},
    trials:[trial('direct',[step(1,verify),step(2,publish)]),
      {policy:'premature_publish',stop:'VERIFICATION_REQUIRED',score:{status:'closed',turns:2,published:false},
        history:[failed,step(2,publish,'VERIFICATION_REQUIRED')]},
      trial('recover',[failed,step(2,verify),step(3,publish)])]}
  assert.throws(()=>normalize('blender',raw),/RECOVERY_ERRORS/)
})
