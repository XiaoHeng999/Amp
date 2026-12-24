import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'
import {inspectRun} from './agent-release.mjs'
import {fingerprint,structure} from './native-duplicates.mjs'
import {splits,render} from './agent-prompts.mjs'
import {loadPackage} from './recovery-quality.mjs'
import {benchmark} from './agent-session.mjs'

// Use source packages for identity, not the final answer or policy's chosen action.
export function catalog(base,groups,composite) {
  const items=new Map()
  function add(id,item) {
    if (items.has(id)) throw Error('DUPLICATE_TASK_ID')
    items.set(id,item)
  }
  for (const split of splits) {
    const dir=join(base,split)
    for (const {entry,primary} of loadPackage(dir).groups) {
      const {id,domain,task}=entry
      let goal
      if (domain==='pcb') goal=[task.reference,task.network,task.dxMm,task.dyMm]
      if (domain==='blender'&&task.id.startsWith('B02-')) goal=[task.edit.slot,task.edit.rgb,task.edit.space]
      if (domain==='code'&&task.id.startsWith('repo-')) goal=Object.values(entry.files).sort()
      if (domain==='search'&&task.id.startsWith('evidence-')) {
        const docs=Object.keys(entry.files).map(file=>JSON.parse(readFileSync(join(dir,'public',id,file))))
        goal=docs.map(({field,revision,active,value})=>
          fingerprint([field,revision,active,typeof value==='string'?value.replace(/^[MS]-[a-f0-9]{8}$/,'ID'):value])).sort()
      }
      if (goal) add(id,{split,domain,primary,goal,instruction:render(entry,split)})
    }
  }
  for (const [split,root] of [['groups',groups],['composite',composite]]) {
    const suite=benchmark(root,split)
    for (const {id,domain} of suite.tasks()) {
      const seed=id.split('-')[1]
      const path=split==='groups'?join(root,seed,'input','demo.kicad_pcb'):join(root,seed+'-direct','source.blend')
      const env=suite.create(id)
      try {
        const instruction=env.initial.instruction
        add(id,{domain,split,instruction,primary:digest(readFileSync(path)),goal:instruction})
      } finally {env.close()}
    }
  }
  return items
}

export function auditOverlap(rows,items,strict=false) {
  const unique=[],removed=[],issues=[],seen=new Map(),tasks=new Map()
  for (const [i,row] of rows.entries()) {
    const {id,domain,split}=row
    const key=fingerprint(row)
    if (seen.has(key)) {removed.push({index:i,kept:seen.get(key),id});continue}
    seen.set(key,i)
    unique.push(row)
    const source=items.get(id)
    if (!source||domain!==source.domain||split!==source.split||
        (row.initial&&row.initial.instruction!==source.instruction)) {
      issues.push({id,code:'SOURCE_MISMATCH'})
      continue
    }
    const task=tasks.get(id)??{id,domain,split,primary:source.primary}
    tasks.set(id,task)
    let shape=null
    if (splits.includes(split)&&['blender','pcb'].includes(domain)) {
      try {shape=structure({domain,direct:row.history})}
      catch {continue}
    }
    const goal=fingerprint([domain,shape,source.goal])
    if (task.goal&&task.goal!==goal) issues.push({id,code:'INCONSISTENT_OBSERVATIONS'})
    task.goal=goal
  }
  const groups=field=>[...Map.groupBy([...tasks.values()].filter(t=>t[field]),t=>t[field]).values()]
    .filter(group=>new Set(group.map(t=>t.split)).size>1)
    .map(group=>group.map(({id,split})=>({id,split})))
  const leaked=groups('primary'),near=groups('goal')
  const unobserved=[...tasks.values()].filter(t=>!t.goal).map(t=>t.id)
  const passed=!issues.length&&!leaked.length&&(!strict||(!near.length&&!unobserved.length))
  const report={version:'amp.overlap.v1',strict,passed,input:rows.length,retained:unique.length,
    tasks:tasks.size,removed,issues,leaked,near,unobserved}
  return {report,unique}
}

// Drop both sides of every near match. Never choose a winner by score or policy.
export function quarantine(rows,items) {
  const {report,unique}=auditOverlap(rows,items,true)
  if (report.issues.length||report.leaked.length||report.unobserved.length)
    return {report,unique:[]}
  const ids=new Set(report.near.flat().map(t=>t.id))
  const kept=unique.filter(r=>!ids.has(r.id))
  const check=auditOverlap(kept,items,true).report
  return {report:{...report,passed:check.passed&&kept.length>0,quarantined:[...ids],
    retained:kept.length,recheck:check},unique:kept}
}

if (import.meta.main) {
  const [base,groups,composite,out,mode,...runs]=process.argv.slice(2)
  if (!runs.length||!['audit','strict','quarantine'].includes(mode))
    throw Error('Usage: agent-overlap.mjs SPLITS GROUPS COMPOSITE NEW_DIR audit|strict|quarantine RUN...')
  const rows=runs.flatMap(root=>inspectRun(root).rows)
  const items=catalog(base,groups,composite)
  const {report,unique}=mode==='quarantine'?quarantine(rows,items):auditOverlap(rows,items,mode==='strict')
  mkdirSync(out)
  save(join(out,'overlap.json'),report)
  console.log({passed:report.passed,retained:unique.length,issues:report.issues.length,
    leaks:report.leaked.length,near:report.near.length,unobserved:report.unobserved.length})
  if (!report.passed) process.exitCode=1
  else writeFileSync(join(out,'episodes.jsonl'),unique.map(r=>JSON.stringify(r)+'\n').join(''),{flag:'wx'})
}
