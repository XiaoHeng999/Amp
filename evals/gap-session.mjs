import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {readBatch} from './model-pairs.mjs'
import {audit} from './control-quality.mjs'
import {version} from './control-dataset.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {designChain} from './search-chain.mjs'
import {searchEnvironment} from './search-session.mjs'
import {loadPackage} from './recovery-quality.mjs'
import {openCode} from './code-session.mjs'
import {syntheticSuite} from './native-synthesis.mjs'
import {compositeSuite} from './blender-composite-session.mjs'

export const gapVersion='amp.gap.control.v1'
export function loadControls(input) {
  const meta=JSON.parse(readFileSync(join(input,'summary.json')))
  if (meta.version!==gapVersion) {
    const tasks=readBatch(input,'tasks',version)
    return {tasks,dataset:audit(tasks).dataset}
  }
  const tasks=readBatch(input,'controls',gapVersion)
  const ids=new Set()
  for (const row of tasks) {
    const {version:v,key,initial,failedTurn:n,trials,...info}=row
    assert.equal(key,fingerprint(info),'GAP_KEY_CHANGED')
    assert.ok(!ids.has(row.id)&&row.gaps===tasks[0].gaps,'INVALID_BATCH')
    ids.add(row.id)
    assert.deepEqual(trials.map(t=>t.policy),['direct','stop_after_rejection','recover'])
    assert.deepEqual(trials.map(t=>t.score.status),['passed','closed','passed'])
    assert.ok(['dev','holdout'].includes(row.split)&&row.split===tasks[0].split,'INVALID_SPLIT')
    for (const {history,score,policy} of trials) {
      assert.ok(score.turns===history.length&&history.length>0&&history.length<=initial.limit,'TURN_CHANGED')
      assert.ok(history.every((h,i)=>h.turn===i+1&&h.request.op==='call'&&
        h.response.done===(i===history.length-1&&policy!=='stop_after_rejection')),'INVALID_TRACE')
    }
    const prefix=trials[1].history
    assert.ok(n===prefix.length&&n>0&&n<initial.limit&&prefix.at(-1).response.ok===false,'INVALID_HANDOFF')
    assert.deepEqual(prefix,trials[2].history.slice(0,n),'PREFIX_CHANGED')
  }
  return {tasks,dataset:fingerprint(tasks)}
}

export const searchSpec=row=>designChain(row.seed,2,false)
function create(row,base,scenes) {
  const {seed,domain,source}=row
  const options={mode:'full'}
  if (domain==='search') {
    const {instruction,docs,required,answer}=searchSpec(row)
    assert.equal(fingerprint(docs),source,'SOURCE_CHANGED')
    return searchEnvironment(instruction,docs,required,answer,options)
  }
  if (domain==='code') {
    const root=join(base,'dev')
    const group=loadPackage(root).groups.find(g=>g.entry.task.id==='repo-'+seed)
    assert.equal(group?.entry.task.sourceDigest,source,'SOURCE_CHANGED')
    return openCode(root,group,'dev',options)
  }
  if (domain==='pcb') {
    const p=row.provenance
    const suite=syntheticSuite(p.seed,p.index+1)(base,'dev')
    assert.deepEqual(suite.tasks().find(t=>t.id===row.id)?.provenance,p,'SOURCE_CHANGED')
    return suite.create(row.id,options)
  }
  assert.equal(domain,'blender')
  assert.ok(Number.isSafeInteger(seed)&&seed>=0)
  const spec=JSON.parse(readFileSync(join(scenes,seed+'-direct','task.json')))
  assert.equal(spec.sourceDigest,source,'SOURCE_CHANGED')
  return compositeSuite(scenes,row.rgb).create('composite-'+seed,options)
}

export async function resumeGap(row,{base,scenes}) {
  const env=create(row,base,scenes)
  try {
    assert.deepEqual(env.initial,row.initial,'INITIAL_CHANGED')
    for (const {request,response} of row.trials[1].history)
      assert.deepEqual(await env.step(request),response,'REPLAY_CHANGED')
    assert.equal(env.score().status,'running')
    const history=env.trace()
    return {...env,initial:{...env.initial,history,remaining:env.initial.limit-history.length}}
  } catch(error) {env.close();throw error}
}
