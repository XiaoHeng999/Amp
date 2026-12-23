import assert from 'node:assert/strict'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {inspectPcb} from '../host/dist/src/domains/pcb/inspection.js'
import {compareChecks,parseRuleReport} from '../host/dist/src/domains/pcb/rule-report.js'
import {makeTask,oracle,scenarios} from './pcb-workflow-tasks.mjs'
import {verifyTrace} from './workflow.mjs'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
const mutations={
  binding:t=>{t.taskDigest='stale'},
  length:t=>{t.calls.splice(1,1)},
  order:t=>{[t.calls[0],t.calls[1]]=[t.calls[1],t.calls[0]]},
  tool:t=>{t.calls[1].tool='inspect_board'},
  arguments:t=>{t.calls[1].args.network='OTHER'},
  observation:t=>{const r=t.calls.at(-1).observation;r.published=!r.published}
}

function evidence(dir,source,expected) {
  const {rules,published}=expected.at(-1).observation
  const path=join(dir,'artifacts','pcb-v1')
  assert.equal(existsSync(path),published)
  for (const name of ['before','after','before.raw','after.raw','delta']) {
    assert.equal(existsSync(join(dir,name+'.json')),rules!==null)
  }
  if (rules===null) return
  const [before,after]=['before','after'].map(name=>{
    const {projectDigest,rulesDigest,...record}=read(join(dir,name+'.json'))
    const parsed=parseRuleReport('drc',readFileSync(join(dir,name+'.raw.json'),'utf8'))
    assert.deepEqual(parsed,record)
    return {...parsed,projectDigest,rulesDigest}
  })
  assert.equal(before.projectDigest,source.digest)
  assert.equal(before.errors,0)
  const delta=compareChecks(before,after)
  assert.deepEqual(delta,read(join(dir,'delta.json')))
  assert.deepEqual(delta.added.map(f=>f.severity+':'+f.rule).sort(),rules)
  if (published) {
    const candidate=readPcbProject(path,'demo')
    assert.equal(after.projectDigest,candidate.digest)
    assert.equal(after.errors,0)
    const position=expected.at(-2).observation.position
    const prior=inspectPcb(source),next=inspectPcb(candidate)
    const order=(a,b)=>a.id.localeCompare(b.id)
    assert.deepEqual(next.footprints.sort(order),prior.footprints.map(fp=>
      fp.reference==='J1'?{...fp,...position}:fp).sort(order))
    assert.deepEqual(next.networks.sort(),prior.networks.sort())
  }
}

export function audit(input) {
  const root=resolve(input)
  const {first,count,version}=read(join(root,'run.json'))
  if (version!=='amp.pcb.workflow.v1'||!Number.isSafeInteger(first)||first<0||
      !Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(first+count)) throw Error('INVALID_RUN')
  const rows=[]
  let injected=0,rejected=0
  for (let seed=first;seed<first+count;seed++) {
    for (const spec of scenarios(seed)) {
      const dir=join(root,spec.id)
      const row={id:spec.id,status:'binding'}
      rows.push(row)
      try {
        const source=readPcbProject(join(dir,'input'),'demo')
        assert.equal(source.digest,readPcbProject(join(root,String(seed),spec.variant),'demo').digest)
        const task=makeTask(spec,source.digest),expected=oracle(spec,source.digest)
        assert.deepEqual(read(join(dir,'task.json')),task)
        assert.deepEqual(read(join(dir,'private/expected.json')),expected)
        const trace=read(join(dir,'trace.json'))
        const status=verifyTrace(task,trace,expected)
        if (status!=='passed') {row.status=status;continue}
        row.status='evidence'
        evidence(dir,source,expected)
        row.status='negative_control'
        for (const [reason,mutate] of Object.entries(mutations)) {
          const bad=structuredClone(trace)
          mutate(bad)
          injected++
          assert.equal(verifyTrace(task,bad,expected),reason)
          rejected++
        }
        row.status='passed'
      } catch(error) {row.error=error.message.slice(0,220)}
    }
  }
  return {total:rows.length,passed:rows.filter(r=>r.status==='passed').length,injected,rejected,rows}
}
if (import.meta.main) {
  const [root,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: pcb-workflow-audit.mjs RUN NEW_REPORT')
  const report=audit(root)
  writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  const {total,passed,injected,rejected}=report
  console.log({total,passed,injected,rejected})
  if (passed!==total) process.exitCode=1
}
