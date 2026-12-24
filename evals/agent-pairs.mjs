import {isDeepStrictEqual as equal} from 'node:util'
import {readFileSync} from 'node:fs'
import {save} from './recovery-suite.mjs'
import {failures} from './episode-report.mjs'

const actions=new Map([['PATCH_TEST_FAILED','patch_module'],['PCB_NEW_VIOLATIONS','plan_footprint_move'],
  ['MATERIAL_MISMATCH','plan_material_edit']])
const calls=row=>row.history.filter(e=>e.request.op==='call').length

function pair(group) {
  const direct=group.find(r=>r.policy==='scripted-direct')
  const retry=group.find(r=>r.policy==='scripted-recovery')
  if (group.length!==2||!direct||!retry) throw Error('UNPAIRED_'+group[0].id)
  const {id,domain,split}=direct
  for (const key of ['domain','split','mode','initial','provenance'])
    if (!equal(direct[key],retry[key])) throw Error('INPUT_DRIFT_'+id)
  const baseline=failures(direct.history).map(([,code])=>code)
  const feedback=failures(retry.history).filter(([,code])=>!baseline.includes(code)&&actions.has(code))
  const examples=feedback.map(([turn,code])=>{
    const name=actions.get(code)
    const match=e=>e.request.op==='call'&&e.request.name===name&&e.response.ok
    const negative=retry.history.slice(0,turn-1).findLast(match)
    const verified=retry.history.slice(turn).find(e=>e.request.op==='call'&&e.response.ok&&
      (name==='patch_module'?e.request.name==='run_tests'&&e.response.passed:e.request.name==='verify_candidate'))
    const positive=verified&&retry.history.slice(turn,verified.turn-1).findLast(match)
    if (!negative) throw Error('MISSING_NEGATIVE_'+id)
    const recovered=!!positive&&retry.passed&&direct.passed&&direct.decision===retry.decision
    return {turn,code,negative,feedback:retry.history[turn-1],positive:recovered?positive:null,
      recoveryTurns:recovered?verified.turn-turn:null,recovered}
  })
  const control=domain==='search'||split==='groups'
  const outcome=!direct.passed||!retry.passed?'failed':direct.decision!==retry.decision?'decision_drift':
    !examples.length?(control?'control':'unresolved'):examples.every(e=>e.recovered)?'recovered':'unresolved'
  return {id,domain,split,outcome,directTurns:direct.history.length,retryTurns:retry.history.length,
    extraCalls:calls(retry)-calls(direct),extraTurns:retry.history.length-direct.history.length,examples}
}

export function compare(rows) {
  if (!rows.length) throw Error('EMPTY_DATASET')
  const pairs=[...Map.groupBy(rows,r=>r.id).values()].map(pair)
  function summarize(items) {
    const sum=key=>items.reduce((n,p)=>n+p[key],0)
    const recovered=items.filter(p=>p.outcome==='recovered')
    const controls=items.filter(p=>p.outcome==='control').length
    return {tasks:items.length,controls,recovered:recovered.length,other:items.length-controls-recovered.length,
      directTurns:sum('directTurns'),retryTurns:sum('retryTurns'),extraTurns:sum('extraTurns'),extraCalls:sum('extraCalls'),
      meanExtraTurns:recovered.length?recovered.reduce((n,p)=>n+p.extraTurns,0)/recovered.length:null}
  }
  return {version:'amp.pairs.v1',overall:summarize(pairs),
    domains:Object.fromEntries([...Map.groupBy(pairs,p=>p.domain)].map(([d,g])=>[d,summarize(g)])),pairs}
}

if (import.meta.main) {
  const [file,out]=process.argv.slice(2)
  const report=compare(readFileSync(file,'utf8').trim().split('\n').map(JSON.parse))
  save(out,report)
  console.log(report.overall)
}
