import assert from 'node:assert/strict'
import {isDeepStrictEqual as equal} from 'node:util'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {attribute} from './agent-attribution.mjs'
import {version} from './control-dataset.mjs'
import {audit} from './control-quality.mjs'
import {readBatch} from './model-pairs.mjs'
import {save} from './recovery-suite.mjs'

const calls=history=>history.filter(h=>h.request?.op==='call')
export function measure(task,row) {
  const {failedTurn:n,domain,trials}=task
  for (const k of ['key','id','domain','split','failedTurn']) assert.equal(row[k],task[k],'TASK_CHANGED')
  const {history,score,passed,error}=row
  assert.equal(passed,!error&&score?.status==='passed','OUTCOME_CHANGED')
  if (error?.stage==='setup') {
    assert.ok(!history.length&&!score)
    return {...row,reason:'setup',events:[],metrics:{}}
  }
  assert.deepEqual(history.slice(0,n),trials[2].history.slice(0,n),'PREFIX_CHANGED')
  assert.ok(score.turns===history.length&&row.newTurns===history.length-n&&history.length<=task.initial.limit&&
    history.every((h,i)=>h.turn===i+1),'TURN_CHANGED')
  const suffix=history.slice(n),actual=calls(suffix),expected=calls(trials[2].history.slice(n))
  const matched=actual.filter((h,i)=>h.request.name===expected[i]?.request.name)
  const events=attribute(row).events.filter(e=>e.turn>n)
  const reason=error?.stage??row.stop??(passed?'passed':events.at(-1)?.code??score.status)
  const metrics={
    toolMatch:[matched.length,Math.max(actual.length,expected.length)],
    argumentMatch:[actual.filter((h,i)=>equal(h.request,expected[i]?.request)).length,matched.length],
    accepted:[actual.filter(h=>h.response.ok).length,actual.length],
    turns:[suffix.length,1]
  }
  if (passed) metrics.efficiency=[Math.min(1,(trials[2].history.length-n)/suffix.length),1]
  if (domain==='search') {
    const required=task.origin.params.task.required
    const missing=required.filter(q=>!history.slice(0,n).some(h=>h.response.ok&&equal(h.request.args,q)))
    metrics.evidence=[missing.filter(q=>actual.some(h=>h.request.name==='find_latest'&&h.response.ok&&equal(h.request.args,q))).length,missing.length]
  }
  if (['blender','pcb'].includes(domain)) metrics.verified=[Number(!!score.verified&&!!score.published),1]
  return {...row,reason,events,metrics}
}

export function summarize(rows) {
  const totals=new Map()
  for (const {metrics} of rows) for (const [name,[a,b]] of Object.entries(metrics)) {
    const [x,y]=totals.get(name)??[0,0]
    totals.set(name,[x+a,y+b])
  }
  const metrics=Object.fromEntries([...totals].map(([k,[sum,count]])=>[k,{sum,count,value:count?sum/count:null}]))
  const failures=Map.groupBy(rows.filter(r=>!r.passed),r=>r.reason)
  const passed=rows.filter(r=>r.passed).length
  return {total:rows.length,passed,recoveryRate:passed/rows.length,metrics,
    failures:Object.fromEntries([...failures].map(([k,g])=>[k,g.length]))}
}

export function analyzeRun(input,run,label) {
  const tasks=readBatch(input,'tasks',version)
  const {dataset}=audit(tasks)
  const meta=JSON.parse(readFileSync(join(run,'summary.json')))
  assert.equal(meta.dataset,dataset,'DATASET_CHANGED')
  const episodes=readBatch(run,'episodes','amp.control.run.v1')
  const selected=tasks.filter(t=>[t.id,t.domain,t.split,'all'].includes(meta.selector))
  assert.equal(selected.length,episodes.length,'SELECTION_CHANGED')
  const rows=episodes.map((row,i)=>measure(selected[i],row))
  const overall=summarize(rows)
  assert.equal(overall.passed,meta.passed,'TOTAL_CHANGED')
  assert.equal(overall.total,meta.total,'TOTAL_CHANGED')
  assert.equal(rows.filter(r=>r.error).length,meta.errors,'ERROR_COUNT_CHANGED')
  const domains=Object.fromEntries([...Map.groupBy(rows,r=>r.domain)].map(([k,g])=>[k,summarize(g)]))
  return {version:'amp.control.metrics.v1',label:label||meta.policy,policy:meta.policy,dataset,
    inference:meta.inference,release:meta.release,episodes:meta.sha256,overall,domains,rows}
}
if (import.meta.main) {
  const [input,run,out,label]=process.argv.slice(2)
  const report=analyzeRun(input,run,label)
  save(out,report)
  console.log(report.overall)
}
