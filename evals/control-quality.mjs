import assert from 'node:assert/strict'
import {readBatch} from './model-pairs.mjs'
import {version,normalize} from './control-dataset.mjs'
import {save} from './recovery-suite.mjs'
import {fingerprint} from './native-duplicates.mjs'

const count=(rows,fn)=>Object.fromEntries([...Map.groupBy(rows,fn)].map(([k,g])=>[k,g.length]))
function condition({domain,origin:{params},trials}) {
  if (domain==='search') return (params.trap?'decoy_'+params.hop:'plain')+'/'+params.task.answer.state
  if (domain==='code') return params.defectFile
  return trials[2].history.filter(h=>!h.response.ok).map(h=>h.response.code).join('+')
}

function summarize(rows) {
  const calls=rows.flatMap(r=>r.trials.flatMap(t=>t.history))
  return {tasks:rows.length,trials:3*rows.length,partitions:count(rows,r=>r.split),
    conditions:count(rows,condition),failedTurns:count(rows,r=>r.failedTurn),
    recoveryExtraTurns:count(rows,r=>r.trials[2].score.turns-r.trials[0].score.turns),
    remainingAfterRecovery:count(rows,r=>r.initial.limit-r.trials[2].score.turns),
    negativeOutcomes:count(rows,r=>r.trials[1].stop??r.trials[1].score.status),
    calls:count(calls,h=>h.request.name)}
}

export function audit(rows) {
  const ids=new Set(),inputs=new Set(),families=new Map()
  for (const row of rows) {
    const {id,domain,source,initial,failedTurn,trials,split,origin:{format,key,params}}=row
    const raw={version:format,key,...params,trials}
    if (domain!=='search') Object.assign(raw,{id,source,initial,failedTurn,split})
    if (['pcb','blender'].includes(domain)) raw.domain=domain
    assert.deepEqual(row,normalize(domain,raw,split),'NORMALIZATION_CHANGED')
    const input=fingerprint([domain,source,initial.instruction])
    if (ids.has(id)||inputs.has(input)) throw Error('DUPLICATE_TASK '+id)
    ids.add(id)
    inputs.add(input)
    const family=fingerprint([domain,domain==='search'?params.seed:source])
    if (families.has(family)&&families.get(family)!==split) throw Error('SPLIT_LEAK '+id)
    families.set(family,split)
  }
  const groups=Map.groupBy(rows,r=>r.domain)
  if (groups.size!==4) throw Error('INCOMPLETE_DOMAINS')
  return {version:'amp.control.quality.v1',dataset:fingerprint(rows),families:families.size,
    overall:summarize(rows),domains:Object.fromEntries([...groups].map(([d,g])=>[d,summarize(g)]))}
}

if (import.meta.main) {
  const [input,file]=process.argv.slice(2)
  const report=audit(readBatch(input,'tasks',version))
  save(file,report)
  console.table(Object.entries(report.domains).map(([domain,r])=>({domain,tasks:r.tasks,trials:r.trials,
    extraTurns:JSON.stringify(r.recoveryExtraTurns)})))
}
