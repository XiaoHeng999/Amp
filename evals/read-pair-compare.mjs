import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {dataset,quality} from './read-quality.mjs'
import {audit} from './read-audit.mjs'
import {save} from './read-split.mjs'
import {gate} from './read-pair-gate.mjs'

export function match(dev,test,projects) {
  const sides=new Map()
  for (const [side,group] of Object.entries({dev,test})) {
    for (const {origin} of group) {
      if (sides.has(origin)) throw Error('DUPLICATE_BASE_ORIGIN')
      sides.set(origin,side)
    }
  }
  const groups=Map.groupBy(projects,p=>p.origin)
  if (groups.size!==sides.size||[...sides.keys()].some(key=>groups.get(key)?.length!==2)) {
    throw Error('UNMATCHED_ORIGINS')
  }
  return Map.groupBy(projects,p=>sides.get(p.origin))
}

function metrics(root) {
  const dev=join(root,'dev'),test=join(root,'test')
  const result=audit(dev,test)
  if (result.conflicts.length) throw Error('LEAKAGE')
  const {overall,byFamily}=result.devMajority
  return {...result,majorityRate:overall.passed/overall.total,
    rates:Object.fromEntries(Object.entries(byFamily).map(([name,r])=>[name,r.passed/r.total]))}
}

export function compare(base,paired,out) {
  const dev=dataset(join(base,'dev')),test=dataset(join(base,'test'))
  const data=dataset(paired)
  if (!gate(data).passed) throw Error('QUALITY_GATE_FAILED')
  const groups=match(dev.projects,test.projects,data.projects)
  const before=metrics(base)
  mkdirSync(out)
  for (const [side,projects] of groups) save(paired,join(out,side),projects)
  const after=metrics(out)
  const report={before,after,deltaPoints:Number((100*(after.majorityRate-before.majorityRate)).toFixed(6)),
    constantBefore:quality({projects:[...dev.projects,...test.projects],tasks:[...dev.tasks,...test.tasks],
      answers:new Map([...dev.answers,...test.answers])}).constantFamilies,
    constantAfter:quality(data).constantFamilies}
  writeFileSync(join(out,'comparison.json'),JSON.stringify(report,null,2)+'\n')
  return report
}

if (import.meta.main) {
  const [base,paired,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: read-pair-compare.mjs ORIGINAL_SPLIT PAIRED_DATA NEW_DIR')
  const {before,after,deltaPoints}=compare(base,paired,out)
  console.log({before:before.devMajority.overall,after:after.devMajority.overall,deltaPoints})
}
