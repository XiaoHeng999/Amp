import {writeFileSync} from 'node:fs'
import {digest} from './read-dataset.mjs'
import {canonical,dataset,family,template} from './read-quality.mjs'
import {keys} from './read-split.mjs'
import {score} from './read-score.mjs'

export function overlap(dev,test) {
  const conflicts=[]
  for (const key of keys) {
    const byValue=Map.groupBy(dev.projects,p=>p[key])
    for (const p of test.projects) {
      const matches=byValue.get(p[key])
      if (matches) conflicts.push({key,dev:matches.map(other=>other.id),test:p.id})
    }
  }
  const count=key=>{
    const known=new Set(dev.tasks.map(key))
    return test.tasks.filter(t=>known.has(key(t))).length
  }
  return {conflicts,repeatedInstructions:count(t=>canonical([family(t),t.instruction])),
    repeatedTemplates:count(t=>canonical([family(t),template(t)]))}
}

// No test answers, files or observations are available to this predictor.
export function majority(dev,tasks) {
  const modes=new Map()
  for (const [name,group] of Map.groupBy(dev.tasks,family)) {
    const values=group.map(t=>dev.answers.get(t.task_id).expected)
    const ranked=[...Map.groupBy(values,canonical)].sort(([a,x],[b,y])=>
      y.length-x.length||(a<b?-1:a>b?1:0))
    modes.set(name,ranked[0][1][0])
  }
  return tasks.filter(t=>modes.has(family(t))).map(t=>({
    task_id:t.task_id,task_digest:digest(JSON.stringify(t)),status:'answered',answer:modes.get(family(t))
  }))
}

export function audit(devRoot,testRoot) {
  const dev=dataset(devRoot),held=dataset(testRoot)
  const report={dev:dev.tasks_digest,test:held.tasks_digest,testTasks:held.tasks.length,...overlap(dev,held)}
  if (report.conflicts.length) return report
  const {overall,byDomain,byFamily}=score(testRoot,majority(dev,held.tasks))
  return {...report,devMajority:{overall,byDomain,byFamily}}
}
if (import.meta.main) {
  const [dev,test,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: read-audit.mjs DEV TEST NEW_REPORT')
  const report=audit(dev,test)
  writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log({conflicts:report.conflicts.length,templates:report.repeatedTemplates,
    instructions:report.repeatedInstructions,baseline:report.devMajority?.overall})
  if (report.conflicts.length) process.exitCode=1
}
