import assert from 'node:assert/strict'
import {join} from 'node:path'
import {loadPackage} from './recovery-quality.mjs'
import {openCode} from './code-session.mjs'
import {serve} from './agent-environment.mjs'
import {splits} from './agent-prompts.mjs'
import {readBatch} from './model-pairs.mjs'
import {fingerprint} from './native-duplicates.mjs'

// Resume the original episode. Earlier actions count against the same turn budget.
export function resumeCode(base,row) {
  const {id,split,source,seed,key,trials,failedTurn}=row
  if (!splits.includes(split)||key!==fingerprint([source,split,id])) throw Error('INVALID_SOURCE')
  const root=join(base,split)
  const group=loadPackage(root).groups.find(g=>g.entry.id===id)
  if (!group||group.seed!==seed||group.entry.task.sourceDigest!==source) throw Error('SOURCE_CHANGED')
  const env=openCode(root,group,split,{mode:'full'})
  const prefix=trials[1].history.slice(0,-1)
  assert.deepEqual(prefix,trials[2].history.slice(0,failedTurn),'PREFIX_CHANGED')
  assert.deepEqual(prefix.map(h=>h.request.name),['run_tests','read_project','patch_module','run_tests'])
  for (const {request} of prefix) env.step(request)
  const history=env.trace()
  assert.deepEqual(history,prefix,'REPLAY_CHANGED')
  assert.equal(history.at(-1).response.passed,false)
  assert.equal(env.score().revision,1)
  return {...env,initial:{...env.initial,history,remaining:env.initial.limit-history.length}}
}

if (import.meta.main) {
  const [base,input,id]=process.argv.slice(2)
  const row=readBatch(input,'controls','amp.code.control.v1').find(r=>r.id===id)
  if (!row) throw Error('UNKNOWN_TASK')
  await serve(resumeCode(base,row))
}
