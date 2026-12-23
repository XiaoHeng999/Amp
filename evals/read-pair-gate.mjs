// Paired read suites must change one answer while preserving all eight prompts.
import {writeFileSync} from 'node:fs'
import {overlap} from './read-audit.mjs'
import {canonical,dataset,quality} from './read-quality.mjs'

export function checkPair(group) {
  if (group.length!==2) return 'PAIR_SIZE'
  const [a,b]=group
  if (a.primary===b.primary) return 'SAME_PRIMARY'
  const family=a.domain==='pcb'?'absent':'missing'
  const labels=a.domain==='pcb'?['found','not_found']:
    [{status:'found',count:1},{status:'not_found',count:0}]
  const prompts=p=>canonical(Object.fromEntries(p.tasks.map(t=>[t.family,[t.instruction,t.allowed_tools]])))
  if (prompts(a)!==prompts(b)) return 'PROMPT_DRIFT'
  const facts=group.map(p=>Object.fromEntries(p.tasks.map((t,i)=>[t.family,p.oracles[i].expected])))
  const pair=facts.map(x=>canonical(x[family])).sort()
  if (canonical(pair)!==canonical(labels.map(canonical).sort())) return 'PRESENCE_LABELS'
  for (const x of facts) delete x[family]
  if (canonical(facts[0])!==canonical(facts[1])) return 'UNRELATED_ANSWER_DRIFT'
  return null
}

export function confirmationErrors(reference,data) {
  const {conflicts,repeatedTemplates}=overlap(reference,data)
  const errors=[]
  if (conflicts.length) errors.push({reason:'REFERENCE_OVERLAP',conflicts})
  if (repeatedTemplates) errors.push({reason:'REFERENCE_TEMPLATE',repeatedTemplates})
  return errors
}

export function gate(data,reference) {
  const stats=quality(data)
  const errors=reference?confirmationErrors(reference,data):[],warnings=[]
  const groups=Map.groupBy(data.projects,p=>p.origin)
  for (const group of groups.values()) {
    const reason=checkPair(group)
    if (reason) errors.push({reason,projects:group.map(p=>p.id)})
  }
  for (const key of ['primary','behavior']) {
    for (const projects of stats.duplicates[key]) errors.push({reason:'DUPLICATE_'+key,projects})
  }
  for (const name of stats.constantFamilies) {
    const list=name==='pcb.coverage'?warnings:errors
    list.push({reason:'CONSTANT_ANSWER',family:name})
  }
  for (const [name,row] of Object.entries(stats.families)) {
    if (row.templates===1) warnings.push({reason:'SINGLE_TEMPLATE',family:name})
  }
  return {tasks_digest:data.tasks_digest,reference:reference?.tasks_digest,groups:groups.size,passed:errors.length===0,errors,warnings}
}
if (import.meta.main) {
  const [root,out,reference]=process.argv.slice(2)
  if (!out) throw Error('Usage: read-pair-gate.mjs DATASET NEW_REPORT [REFERENCE_DATASET]')
  const result=gate(dataset(root),reference?dataset(reference):undefined)
  writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'})
  console.log({groups:result.groups,errors:result.errors.length,warnings:result.warnings.length})
  if (!result.passed) process.exitCode=1
}
