import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pairRuns} from './native-pairs.mjs'

test('pair by source, errors and verified state, allowing disclosure before publish',t=>{
  const root=mkdtempSync(join(tmpdir(),'native-pairs-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const dirs=['direct','retry'].map(name=>join(root,name))
  function write(retry,{xMm=2,seed=42,code='WRONG_TARGET'}={}) {
    const dir=dirs[Number(retry)],id='pcb-42-v1'
    mkdirSync(join(dir,id),{recursive:true})
    const history=[]
    function add(name,response,done=false,op='call') {
      history.push({turn:history.length+1,request:{op,name,args:{revision:2}},response:{done,...response}})
    }
    if (retry) add('plan_footprint_move',{ok:false,code})
    add('verify_candidate',{ok:true,xMm})
    add('publish_candidate',{ok:true},false,'describe')
    add('publish_candidate',{ok:true},true)
    const score={revision:2,turns:history.length,verified:true,published:true,status:'passed'}
    const row={id,domain:'pcb',split:'dev',provenance:{seed},score,passed:true}
    writeFileSync(join(dir,'summary.json'),JSON.stringify({policy:retry?'native-fault-target':'scripted-direct',rows:[row]}))
    writeFileSync(join(dir,id,'episode.json'),JSON.stringify({history,score,initial:{instruction:'move'}}))
  }
  write(false)
  write(true)
  assert.equal(pairRuns(...dirs)[0].extraTurns,1)
  write(true,{xMm:1})
  assert.throws(()=>pairRuns(...dirs),/RESULT_DRIFT/)
  write(true,{seed:1})
  assert.throws(()=>pairRuns(...dirs),/UNPAIRED/)
  write(true,{code:'OTHER'})
  assert.throws(()=>pairRuns(...dirs),/UNEXPECTED_ERRORS/)
})
