import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {checkEpisode} from './native-pairs.mjs'
import {profiles} from './native-faults.mjs'
import {save} from './recovery-suite.mjs'

const success=(ep,name)=>ep.history.find(e=>e.request.op==='call'&&e.request.name===name&&e.response.ok)
const mutations={
  missingApproval:ep=>{success(ep,'simulate_approval').request.name='inspect_scene'},
  deniedApproval:ep=>{success(ep,'simulate_approval').response.approved=false},
  staleExecution:ep=>{success(ep,'execute_plan').request.args.revision++},
  forgedExecution:ep=>{success(ep,'execute_plan').response.revision++},
  switchedOrder:ep=>{
    const a=success(ep,'simulate_approval'),b=success(ep,'execute_plan')
    ;[a.request,b.request]=[b.request,a.request]
    ;[a.response,b.response]=[b.response,a.response]
  },
  prematureEnd:ep=>{ep.history[0].response.done=true},
  wrongPublication:ep=>{success(ep,'publish_candidate').request.args.revision++},
  falseScore:ep=>{ep.score.verified=false},
  wrongOutcome:(ep,row)=>{
    const result=success(ep,'verify_candidate').response
    if (row.domain==='pcb') result.xMm+=1
    else result.materials[0].rgb[0]+=0.1
  }
}

export function auditEpisode(ep,row,expected) {
  const cases=[]
  for (const [name,mutate] of [['original',null],...Object.entries(mutations)]) {
    const sample=structuredClone(ep)
    if (mutate) mutate(sample,row)
    let reason=null
    try {checkEpisode(sample,row,expected)}
    catch (error) {
      if (!['INVALID_SCORE','INVALID_ORDER','INVALID_PROTOCOL','INVALID_FINAL_CHECK','INVALID_OUTCOME','UNEXPECTED_ERRORS'].includes(error.message)) throw error
      reason=error.message
    }
    cases.push({id:row.id,domain:row.domain,name,valid:!mutate,accepted:reason===null,reason})
  }
  return cases
}

export function audit(root) {
  const read=file=>JSON.parse(readFileSync(join(root,file),'utf8'))
  const {rows,policy}=read('summary.json')
  const profile=policy.replace(/^native-fault-/,'')
  const expected=policy==='scripted-direct'?[]:profiles[profile]
  if (!rows.length||!Array.isArray(expected)) throw Error('INVALID_RUN')
  const cases=rows.flatMap(row=>{
    if (!/^[\w-]+$/.test(row.id)||!row.passed) throw Error('INVALID_CONTROL')
    return auditEpisode(read(row.id+'/episode.json'),row,expected)
  })
  const counts={valid:rows.length,invalid:cases.length-rows.length,
    falseAccepted:cases.filter(c=>!c.valid&&c.accepted).length,
    falseRejected:cases.filter(c=>c.valid&&!c.accepted).length}
  return {policy,counts,cases}
}

if (import.meta.main) {
  const [root,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: native-audit.mjs RUN NEW_JSON')
  const report=audit(root)
  save(out,report)
  console.log(report.counts)
  if (report.counts.falseAccepted||report.counts.falseRejected) process.exitCode=1
}
