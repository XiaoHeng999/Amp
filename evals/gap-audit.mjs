import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fingerprint} from './native-duplicates.mjs'
import {readBatch} from './model-pairs.mjs'
import {save} from './recovery-suite.mjs'
import {syntheticSuite} from './native-synthesis.mjs'
import {pcbCase} from './pcb-gap.mjs'
import {searchCase} from './search-gap.mjs'

export async function regenerate(report,base,row) {
  assert.equal(row.gaps,fingerprint(report),'GAPS_CHANGED')
  if (row.domain==='search') return searchCase(report,row.seed,row.profile)
  assert.equal(row.domain,'pcb','INVALID_DOMAIN')
  const {seed,index}=row.provenance
  const suite=syntheticSuite(seed,index+1)(base,'dev')
  const task=suite.tasks().find(t=>t.id===row.id&&t.domain==='pcb')
  assert.ok(task,'UNKNOWN_TASK')
  return pcbCase(report,suite,task)
}

export async function auditGaps(report,base,rows) {
  const sources=new Set(),ids=new Set(),patterns=new Set(),inputs=new Set()
  let trials=0
  for (const row of rows) {
    const source=row.domain==='pcb'?row.provenance.sourceDigest:row.source
    const input=fingerprint([source,row.initial.instruction])
    if (ids.has(row.id)||inputs.has(input)) throw Error('DUPLICATE_TASK')
    assert.deepEqual(await regenerate(report,base,row),row,'CONTROL_CHANGED')
    inputs.add(input)
    ids.add(row.id)
    sources.add(source)
    trials+=row.trials.length
    for (const id of row.patterns) patterns.add(id)
  }
  return {version:'amp.gap.audit.v1',gaps:fingerprint(report),dataset:fingerprint(rows),
    tasks:ids.size,sources:sources.size,trials,patterns:[...patterns],
    domains:Object.fromEntries([...Map.groupBy(rows,r=>r.domain)].map(([k,g])=>[k,g.length]))}
}

if (import.meta.main) {
  const [file,base,out,...roots]=process.argv.slice(2)
  if (!roots.length) throw Error('EMPTY_INPUT')
  const report=JSON.parse(readFileSync(file))
  const result=await auditGaps(report,base,roots.flatMap(root=>readBatch(root,'controls','amp.gap.control.v1')))
  save(out,result)
  console.log(result)
}
