import {join} from 'node:path'
import assert from 'node:assert/strict'
import {openCode} from './code-session.mjs'
import {playCode} from './code-baselines.mjs'
import {splits} from './agent-prompts.mjs'
import {loadPackage} from './recovery-quality.mjs'
import {designRepo} from './repo-recovery.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {writeBatch} from './model-pairs.mjs'

export function codeControl(root,group,split) {
  const {entry,seed}=group
  const {fixed,file}=designRepo(seed)
  const create=()=>openCode(root,group,split,{mode:'full'})
  function solve(retry) {
    const env=create()
    playCode({initial:env.initial,step:env.step},retry)
    assert.deepEqual(env.artifact(),fixed,'WRONG_ARTIFACT')
    assert.equal(env.score().status,'passed')
    return {policy:retry?'recover':'direct',history:env.trace(),score:env.score()}
  }
  const direct=solve(false),recover=solve(true)
  const failed=recover.history.find(h=>h.request.name==='run_tests'&&h.response.revision===1)
  assert.equal(failed?.response.passed,false,'EXPECTED_FAILED_EDIT')
  const env=create()
  for (const {request,response} of recover.history.slice(0,failed.turn))
    assert.deepEqual(env.step(request),response,'PREFIX_CHANGED')
  const rejection=env.step({op:'call',name:'publish_project',args:{revision:failed.response.revision}})
  assert.equal(rejection.code,'RETEST_REQUIRED')
  assert.equal(env.artifact(),null)
  env.close()
  const rejected={policy:'premature_publish',history:env.trace(),score:env.score(),stop:rejection.code}
  const source=entry.task.sourceDigest
  return {version:'amp.code.control.v1',key:fingerprint([source,split,entry.id]),id:entry.id,
    seed,split,source,defectFile:file,initial:env.initial,failedTurn:failed.turn,trials:[direct,rejected,recover]}
}

export function collectCode(base,out) {
  const rows=[],seen=new Set()
  for (const split of splits) {
    const root=join(base,split)
    const groups=loadPackage(root).groups.filter(g=>g.entry.domain==='code'&&g.entry.task.id.startsWith('repo-'))
    if (!groups.length) throw Error('EMPTY_CODE_SPLIT')
    for (const group of groups) {
      const row=codeControl(root,group,split)
      if (seen.has(row.source)) throw Error('DUPLICATE_PROJECT')
      seen.add(row.source)
      rows.push(row)
    }
  }
  const counts=fn=>Object.fromEntries([...Map.groupBy(rows,fn)].map(([k,g])=>[k,g.length]))
  return writeBatch(out,'controls','amp.code.control.v1',rows,{
    partitions:counts(r=>r.split),defects:counts(r=>r.defectFile),trials:rows.length*3})
}
if (import.meta.main) console.log(collectCode(...process.argv.slice(2)))
