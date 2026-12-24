import {readFileSync} from 'node:fs'
import {failures} from './episode-report.mjs'
import {save} from './recovery-suite.mjs'

const taxonomy={
  tool:'UNKNOWN_TOOL TOOL_UNAVAILABLE UNKNOWN_OPERATION',
  argument:'INVALID_ARGUMENT INVALID_NAME SLOT_NOT_FOUND WRONG_TARGET WRONG_GROUP LINE_MISMATCH NO_CHANGE UNSUPPORTED_PATCH',
  sequence:'SCHEMA_REQUIRED BASELINE_REQUIRED READ_REQUIRED RESTORE_FIRST RETEST_REQUIRED INSPECTION_REQUIRED WRONG_PRIORITY APPROVAL_REQUIRED PLAN_REQUIRED STALE_REVISION CANDIDATE_REQUIRED VERIFICATION_REQUIRED CANDIDATE_EXISTS',
  constraint:'CLEARANCE PCB_NEW_VIOLATIONS FOOTPRINT_COLLISION OUTSIDE_BOARD FOOTPRINT_LOCKED BLOCKED',
  verification:'PATCH_TEST_FAILED MATERIAL_MISMATCH GEOMETRY_MISMATCH POSITION_MISMATCH REGRESSION',
  evidence:'NO_EVIDENCE MISSING_EVIDENCE',
  answer:'WRONG_ANSWER',
  environment:'EXECUTION_ERROR SOURCE_CHANGED KICAD_UNAVAILABLE BLENDER_UNAVAILABLE UNAVAILABLE',
  budget:'BUDGET_EXHAUSTED',
  approval:'DENIED'
}
const classes=new Map(Object.entries(taxonomy).flatMap(([key,codes])=>codes.split(' ').map(code=>[code,key])))
const count=(rows,key)=>Object.fromEntries([...Map.groupBy(rows,key)].map(([k,v])=>[k,v.length]))

export function attribute(row) {
  const {id,domain,split,history,score,decision,passed}=row
  const events=failures(history).map(([turn,code])=>{
    const {request}=history[turn-1]
    return {turn,tool:request?.name??null,code,category:classes.get(code.toUpperCase())??'unknown'}
  })
  // Search submissions can be accepted by the tool and still fail the task.
  const terminal=score?.status?.toUpperCase()
  if (!passed&&(!events.length||terminal&&classes.has(terminal)&&events.at(-1).code.toUpperCase()!==terminal)) {
    const code=!score?'SETUP_FAILED':terminal==='PASSED'?'POSTPROCESS_FAILED':terminal??'UNKNOWN'
    events.push({turn:history.length||null,tool:history.at(-1)?.request?.name??null,code,
      category:classes.get(code)??(!score||terminal==='PASSED'?'pipeline':'unknown')})
  }
  const disposition=!passed?'failed':decision==='refused'?'correct_refusal':events.length?'passed_after_feedback':'clean'
  return {id,domain,split,disposition,decision,events}
}

export function attribution(rows) {
  const cases=rows.map(attribute)
  const summarize=group=>({total:group.length,dispositions:count(group,r=>r.disposition),
    feedback:count(group.flatMap(r=>r.events),e=>e.category)})
  return {version:'amp.attribution.v1',overall:summarize(cases),
    domains:Object.fromEntries([...Map.groupBy(cases,r=>r.domain)].map(([d,g])=>[d,summarize(g)])),cases}
}

if (import.meta.main) {
  const [file,out]=process.argv.slice(2)
  const report=attribution(readFileSync(file,'utf8').trim().split('\n').map(JSON.parse))
  save(out,report)
  console.log(report.overall)
}
