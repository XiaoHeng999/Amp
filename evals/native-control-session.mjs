import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {compositeSuite} from './blender-composite-session.mjs'
import {openPcb} from './pcb-session.mjs'
import {loadPackage} from './recovery-quality.mjs'
import {resumeNative} from './native-controls.mjs'
import {readBatch} from './model-pairs.mjs'
import {splits} from './agent-prompts.mjs'
import {serve} from './agent-environment.mjs'
import {fingerprint} from './native-duplicates.mjs'

export async function openControl(base,row) {
  const {id,domain,split,source,trials,failedTurn}=row
  if (row.key!==fingerprint({id,domain,split,source})) throw Error('INVALID_KEY')
  const prefix=trials[1].history.slice(0,-1)
  assert.deepEqual(prefix,trials[2].history.slice(0,failedTurn),'PREFIX_CHANGED')
  if (domain==='pcb'&&splits.includes(split)) {
    const root=join(base,split)
    const group=loadPackage(root).groups.find(g=>g.entry.id===id&&g.entry.domain===domain)
    if (!group||group.entry.task.sourceDigest!==source) throw Error('SOURCE_CHANGED')
    return resumeNative(()=>openPcb(root,group,split,{mode:'full'}),prefix,'PCB_NEW_VIOLATIONS')
  }
  if (domain==='blender'&&split==='composite') {
    const suite=compositeSuite(base)
    const task=suite.tasks().find(t=>t.id===id)
    if (!task) throw Error('UNKNOWN_TASK')
    const spec=JSON.parse(readFileSync(join(base,task.provenance.seed+'-direct','task.json')))
    if (spec.sourceDigest!==source) throw Error('SOURCE_CHANGED')
    return resumeNative(()=>suite.create(id,{mode:'full'}),prefix,'GEOMETRY_MISMATCH')
  }
  throw Error('INVALID_PARTITION')
}

if (import.meta.main) {
  const [base,input,id]=process.argv.slice(2)
  const row=readBatch(input,'controls','amp.native.control.v1').find(r=>r.id===id)
  if (!row) throw Error('UNKNOWN_TASK')
  const env=await openControl(base,row)
  try {await serve(env)} finally {env.close()}
}
