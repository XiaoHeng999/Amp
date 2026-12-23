import {isDeepStrictEqual} from 'node:util'
import {validateWorkflow} from './workflow.mjs'

// Only explicitly independent read steps may trade places in a reference path.
export function grade(task,trace,expected) {
  const hash=validateWorkflow(task)
  if (!expected.length) throw Error('EMPTY_REFERENCE')
  const steps=new Map(task.steps.map(s=>[s.id,s]))
  const refs=new Map(expected.map(r=>[r.id,r]))
  const visited=new Set()
  for (const r of expected) {
    const s=steps.get(r.id)
    if (!s||visited.has(r.id)||s.needs.some(id=>!visited.has(id))) throw Error('INVALID_REFERENCE')
    visited.add(r.id)
  }
  const bound=trace?.version==='amp.trace.v1'&&trace.taskDigest===hash&&Array.isArray(trace.calls)
  const calls=bound?trace.calls:[]
  const done=new Set(),seen=new Set(),issues=[]
  let tools=0,args=0,duplicates=0,elapsedMs=0
  if (!bound) issues.push({reason:'binding'})
  for (const [i,c] of calls.entries()) {
    const ref=refs.get(c?.id),step=steps.get(c?.id)
    const fail=reason=>issues.push({index:i,id:c?.id,reason})
    if (Number.isFinite(c?.elapsedMs)&&c.elapsedMs>=0) elapsedMs+=c.elapsedMs
    else fail('timing')
    if (!ref) {fail('unexpected');continue}
    if (seen.has(c.id)) {duplicates++;fail('duplicate');continue}
    seen.add(c.id)
    if (c.tool!==step.tool) {fail('tool');continue}
    tools++
    if (!isDeepStrictEqual(c.args,ref.args)) {fail('arguments');continue}
    args++
    const next=expected.find(r=>!done.has(r.id))
    const group=step.parallelReadGroup
    const reorder=group&&next&&expected.slice(expected.indexOf(next),expected.indexOf(ref)+1)
      .every(r=>steps.get(r.id).parallelReadGroup===group)
    if ((next?.id!==c.id&&!reorder)||step.needs.some(id=>!done.has(id))) {fail('order');continue}
    if (c.error!==undefined) {fail('execution');continue}
    if (!Object.hasOwn(c,'observation')||!isDeepStrictEqual(c.observation,ref.observation)) {
      fail('observation');continue
    }
    done.add(c.id)
  }
  const missing=expected.filter(r=>!seen.has(r.id)).map(r=>r.id)
  if (missing.length) issues.push({reason:'missing',ids:missing})
  return {status:issues[0]?.reason??'passed',completed:done.size,required:expected.length,
    fraction:done.size/expected.length,calls:calls.length,tools,args,duplicates,elapsedMs,issues}
}

export function summarizeGrades(grades) {
  if (!grades.length) throw Error('EMPTY_GRADES')
  const sum=field=>grades.reduce((n,g)=>n+g[field],0)
  const calls=sum('calls')
  const times=grades.map(g=>g.elapsedMs).sort((a,b)=>a-b)
  return {total:grades.length,passed:grades.filter(g=>g.status==='passed').length,
    byStatus:Object.fromEntries([...Map.groupBy(grades,g=>g.status)].map(([s,rows])=>[s,rows.length])),
    completed:sum('completed'),required:sum('required'),calls,duplicates:sum('duplicates'),
    toolAccuracy:calls?sum('tools')/calls:null,argumentAccuracy:sum('tools')?sum('args')/sum('tools'):null,
    medianRecordedMs:(times[Math.floor((times.length-1)/2)]+times[Math.floor(times.length/2)])/2}
}
