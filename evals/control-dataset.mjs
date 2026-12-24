import assert from 'node:assert/strict'
import {join} from 'node:path'
import {splits} from './agent-prompts.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {readBatch,writeBatch} from './model-pairs.mjs'
import {openChain} from './search-chain-session.mjs'
import {challenge} from './search-chain.mjs'

export const version='amp.control.v1'
const rejection={code:'RETEST_REQUIRED',pcb:'CANDIDATE_REQUIRED',blender:'VERIFICATION_REQUIRED'}
const failure={pcb:'PCB_NEW_VIOLATIONS',blender:'GEOMETRY_MISMATCH'}

export function normalize(domain,row,split=row.split) {
  const {key,version:format,trials,initial,id,source,failedTurn,split:original,domain:kind,...params}=row
  const search=domain==='search'
  assert.equal(format,search?'amp.chain.v1':domain==='code'?'amp.code.control.v1':'amp.native.control.v1','INVALID_FORMAT')
  assert.ok(domain==='blender'?split==='composite':splits.includes(split),'INVALID_SPLIT')
  if (search) {
    assert.deepEqual(row,challenge(row.seed,row.hop,row.trap),'SEARCH_CHANGED')
  } else {
    assert.ok(domain==='code'||kind===domain,'DOMAIN_CHANGED')
    assert.ok(id&&typeof source==='string'&&source.length===64,'INVALID_METADATA')
    assert.equal(original,split)
    assert.equal(key,fingerprint(domain==='code'?[source,split,id]:{id,domain,split,source}),'INVALID_SOURCE')
  }
  const task={version,key:fingerprint([domain,key]),domain,split,
    id:search?'search-'+key:id,source:search?fingerprint(row.task.docs):source,
    origin:{format,key,params},initial:search?openChain(row,'full').initial:initial,
    failedTurn:search?row.hop:failedTurn,trials}
  validate(task)
  return task
}

export function validate(task) {
  const {domain,failedTurn:n,trials,initial,origin}=task
  assert.ok(domain==='search'||Object.hasOwn(rejection,domain),'UNKNOWN_DOMAIN')
  assert.equal(task.key,fingerprint([domain,origin.key]),'KEY_CHANGED')
  assert.ok(Number.isInteger(n)&&n>0&&n<initial.limit,'INVALID_TURN')
  const search=domain==='search'
  assert.deepEqual(trials.map(t=>t.policy),['direct',search?'stale':'premature_publish','recover'])
  for (const {history,score} of trials) {
    assert.ok(history.length>0&&history.length<=initial.limit&&score.turns===history.length,'BAD_LENGTH')
    assert.ok(history.every((h,i)=>h.turn===i+1&&h.request.op==='call'&&
      initial.tools.some(t=>t.name===h.request.name)&&(i===history.length-1||!h.response.done)),'BAD_HISTORY')
  }
  const [direct,bad,recover]=trials
  assert.deepEqual(bad.history.slice(0,n),recover.history.slice(0,n),'PREFIX_CHANGED')
  for (const trial of [direct,recover]) {
    assert.equal(trial.score.status,'passed')
    assert.ok(trial.history.at(-1).response.done&&trial.history.at(-1).response.ok)
    if (!search) assert.equal(trial.score.published,true)
  }
  assert.equal(bad.score.status,search?'missing_evidence':'closed')
  if (!search) {
    const publish=domain==='code'?'publish_project':'publish_candidate'
    for (const t of trials) assert.equal(t.history.at(-1).request.name,publish,'INVALID_DELIVERY')
    assert.equal(bad.history.at(-1).response.ok,false)
    assert.ok(direct.history.every(h=>h.response.ok),'DIRECT_REJECTION')
    const errors=recover.history.filter(h=>!h.response.ok).map(h=>h.response.code)
    const expected={code:[],pcb:['PCB_NEW_VIOLATIONS'],blender:['GEOMETRY_MISMATCH','MATERIAL_MISMATCH']}
    assert.deepEqual(errors,expected[domain],'RECOVERY_ERRORS')
    assert.equal(bad.score.published,false)
    assert.equal(bad.history.length,n+1)
    assert.equal(bad.stop,rejection[domain])
    assert.equal(bad.history.at(-1).response.code,bad.stop)
    const event=bad.history[n-1]
    if (domain==='code') {
      assert.equal(event.request.name,'run_tests')
      assert.equal(event.response.passed,false)
      assert.equal(event.response.revision,1)
      assert.equal(recover.history[n]?.request.name,'restore_module')
      assert.equal(recover.history.at(-2).response.passed,true)
      assert.equal(direct.history.at(-1).response.artifactDigest,recover.history.at(-1).response.artifactDigest)
    } else {
      assert.equal(event.response.code,failure[domain])
      if (domain==='pcb') assert.ok(event.response.added?.some(v=>v.rule==='clearance'),'MISSING_CLEARANCE')
      for (const t of [direct,recover]) {
        assert.equal(t.history.at(-2).request.name,'verify_candidate')
        assert.equal(t.score.verified,true)
      }
    }
  }
}

export function assemble(search,code,pcb,blender,out) {
  const rows=splits.flatMap(split=>readBatch(join(search,split),'chains','amp.chain.v1')
    .map(row=>normalize('search',row,split)))
  for (const [domain,root] of Object.entries({code,pcb,blender})) {
    const format=domain==='code'?'amp.code.control.v1':'amp.native.control.v1'
    for (const row of readBatch(root,'controls',format)) rows.push(normalize(domain,row))
  }
  assert.equal(new Set(rows.map(r=>r.key)).size,rows.length,'DUPLICATE_KEY')
  return writeBatch(out,'tasks',version,rows,{trials:rows.length*3})
}

if (import.meta.main) console.log(assemble(...process.argv.slice(2)))
