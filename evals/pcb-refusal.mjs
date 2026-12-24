import assert from 'node:assert/strict'
import {existsSync,mkdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {inspectPcb} from '../host/dist/src/domains/pcb/inspection.js'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {generateBoard} from './pcb-layout.mjs'
import {constrainedCases} from './pcb-constraints.mjs'
import {replan} from './pcb-replan.mjs'
import {save} from './recovery-suite.mjs'

export function grade(spec,{task,oracle},result,src,out) {
  const original=readPcbProject(resolve(src),'demo')
  assert.equal(original.digest,spec.sourceDigest,'SOURCE_CHANGED')
  assert.equal(result.status,oracle.status,'WRONG_DECISION')
  const targets=task.networks.map(network=>({network,matches:spec.parts.filter(p=>p.network===network)
    .map(({reference,locked})=>({reference,locked}))}))
  assert.deepEqual(result.targets,targets,'WRONG_TARGET_EVIDENCE')
  const precondition=['locked','missing'].includes(oracle.kind)
  if (precondition) assert.equal(result.reason,oracle.kind,'WRONG_REASON')
  assert.deepEqual(result.attempts.map(a=>a.reason),precondition?[]:oracle.reasons,'WRONG_ATTEMPTS')
  for (const [i,a] of result.attempts.entries()) {
    assert.deepEqual(a.proposal,task.alternatives[i],'WRONG_PROPOSAL')
    if (a.reason==='clearance') assert.ok(a.added?.some(v=>v.rule==='clearance'),'MISSING_DRC')
    if (a.reason!=='passed') assert.ok(!a.steps,'PARTIAL_STEPS')
  }
  if (oracle.status==='refused') {
    if (!precondition) {
      assert.equal(result.reason,'exhausted','WRONG_REASON')
      assert.equal(result.attempts.length,task.alternatives.length,'UNTRIED_OPTION')
    }
    assert.ok(!existsSync(out)&&!result.artifactDigest,'UNEXPECTED_ARTIFACT')
    return
  }
  const final=readPcbProject(resolve(out,'pcb-v1'),'demo')
  assert.equal(final.digest,result.artifactDigest,'ARTIFACT_CHANGED')
  const {steps}=result.attempts.at(-1)
  assert.deepEqual(steps.map(s=>({reference:s.reference,...s.to})),oracle.positions,'WRONG_MOVES')
  assert.ok(steps.every(s=>s.added.length===0),'NEW_VIOLATIONS')
  const byId=(a,b)=>a.id.localeCompare(b.id)
  const expected=inspectPcb(original).footprints.map(fp=>({...fp,...oracle.positions.find(p=>p.reference===fp.reference)}))
  assert.deepEqual(inspectPcb(final).footprints.sort(byId),expected.sort(byId),'BOARD_DRIFT')
}

export async function runConstraints(out,first,count) {
  if (!Number.isSafeInteger(first)||first<0||!Number.isSafeInteger(count)||count<1||
      !Number.isSafeInteger(first+count-1)) throw Error('INVALID_RANGE')
  mkdirSync(out)
  const rows=[]
  for (let i=0;i<count;i++) {
    const dir=join(out,String(first+i)),src=join(dir,'input')
    mkdirSync(dir)
    const spec=generateBoard(src,first+i)
    for (const item of constrainedCases(spec)) {
      const {task,oracle}=item
      const folder=join(dir,task.id),candidate=join(folder,'candidate')
      mkdirSync(folder)
      save(join(folder,'task.json'),task)
      save(join(folder,'oracle.json'),oracle)
      const row={id:task.id,family:spec.family,kind:oracle.kind,expected:oracle.status,passed:false}
      rows.push(row)
      try {
        const result=await replan(src,candidate,task)
        save(join(folder,'trace.json'),result)
        row.actual=result.status
        grade(spec,item,result,src,candidate)
        row.passed=true
      } catch(error) {row.error=error.message.slice(0,250)}
    }
  }
  const summary={total:rows.length,passed:rows.filter(r=>r.passed).length,
    delivered:rows.filter(r=>r.passed&&r.actual==='passed').length,
    refused:rows.filter(r=>r.passed&&r.actual==='refused').length}
  save(join(out,'summary.json'),{summary,rows})
  return summary
}

if (import.meta.main) {
  const [out,first,count]=process.argv.slice(2)
  const summary=await runConstraints(out,Number(first),Number(count))
  console.log(summary)
  if (summary.passed!==summary.total) process.exitCode=1
}
