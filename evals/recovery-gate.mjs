// Compare generator coverage and verify that the split is an exact partition of the new package.
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {loadPackage,quality} from './recovery-quality.mjs'
import {save} from './recovery-suite.mjs'

const required=['pcb.create_footprint_candidate','blender.create_material_candidate',
  'code.config.py','code.policy.py','code.convert.py','search.resolved','search.conflict','search.insufficient']

export function compare(previous,current,parts) {
  const before=quality(previous),after=quality(current)
  const errors=[],warnings=[]
  const pending=new Map(current.map(g=>[g.entry.id,g]))
  const seeds=new Map(),reports={}
  for (const name of ['dev','test','confirm']) {
    const groups=parts[name]
    const report=quality(groups)
    reports[name]=report
    for (const branch of required) if (!report.branches[branch]) errors.push({name,branch,reason:'missing_branch'})
    for (const group of groups) {
      const {seed,entry}=group
      if (seeds.has(seed)&&seeds.get(seed)!==name) errors.push({name,seed,reason:'shared_seed'})
      seeds.set(seed,name)
      if (!isDeepStrictEqual(pending.get(entry.id),group)) errors.push({name,id:entry.id,reason:'duplicate_or_changed'})
      pending.delete(entry.id)
    }
  }
  for (const id of pending.keys()) errors.push({id,reason:'unassigned'})
  for (const [domain,n] of Object.entries(before.domains)) {
    if ((after.domains[domain]??0)<n) errors.push({domain,reason:'domain_shrank'})
  }
  const added=Object.keys(after.branches).filter(k=>!before.branches[k])
  const removed=Object.keys(before.branches).filter(k=>!after.branches[k])
  for (const branch of removed) {
    const replaced=['code.limits.py','search.direct'].includes(branch)
    if (!replaced) errors.push({branch,reason:'branch_lost'})
    else warnings.push({branch,reason:'classic_only'})
  }
  const norm=g=>g.entry.task.instruction.normalize('NFKC').replace(/[PM]-[a-f0-9]{8}/g,'ID').replace(/\d+/g,'#').replace(/\s/g,'')
  const dev=new Set(parts.dev.map(norm))
  const reused=parts.confirm.filter(g=>dev.has(norm(g))).length
  if (reused) warnings.push({reason:'confirmation_reuses_dev_prompts',count:reused})
  return {passed:!errors.length,errors,warnings,before,after,added,removed,parts:reports}
}
export function gate(previous,current,split) {
  const parts=Object.fromEntries(['dev','test','confirm'].map(name=>[name,loadPackage(join(split,name)).groups]))
  return compare(loadPackage(previous).groups,loadPackage(current).groups,parts)
}
if (import.meta.main) {
  const [previous,current,split,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: recovery-gate.mjs PREVIOUS CURRENT SPLIT NEW_REPORT')
  const report=gate(previous,current,split)
  save(out,report)
  console.log({passed:report.passed,errors:report.errors,warnings:report.warnings})
  if (!report.passed) process.exitCode=1
}
