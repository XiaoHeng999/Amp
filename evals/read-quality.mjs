// Evaluator-only diagnostics. Do not expose oracle statistics to the agent.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {parseRows,score} from './read-score.mjs'

export function canonical(x) {
  return JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
    Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v)
}
export const template=t=>t.instruction.normalize('NFKC').toLowerCase().replace(/\d+/gu,'#').replace(/\s+/gu,'')
export const family=t=>t.domain+'.'+t.family
const levels={
  direct:'overview absent coverage scene missing',
  targeted:'location pads localization hierarchy dependency',
  structured:'outline network dependencies materials ambiguity spatial'
}
function level(t) {
  return Object.keys(levels).find(k=>levels[k].split(' ').includes(t.family))??'unclassified'
}
function frequencies(items,key) {
  return Object.fromEntries([...Map.groupBy(items,key)].map(([k,v])=>[k,v.length]))
}

export function dataset(root) {
  const {tasks_digest}=score(root,[])
  const load=file=>parseRows(readFileSync(join(root,file),'utf8'))
  const answers=new Map(load('private/answers.jsonl').map(a=>[a.task_id,a]))
  const tasks=load('public/tasks.jsonl')
  const projects=[]
  for (const [id,group] of Map.groupBy(tasks,t=>t.project_id)) {
    const {domain,source_digest,files}=group[0]
    const primary=files[domain==='pcb'?'src/demo.kicad_pcb':'src/sample.blend']
    const oracles=group.map(t=>answers.get(t.task_id))
    const {seed,generator,spec_digest}=oracles[0]
    if (!primary||group.length!==8||new Set(group.map(family)).size!==8||
        group.some(t=>t.domain!==domain||t.source_digest!==source_digest)||
        oracles.some(a=>a.seed!==seed||a.generator!==generator||a.spec_digest!==spec_digest)) {
      throw Error('INVALID_PROJECT '+id)
    }
    const behavior=digest(canonical(Object.fromEntries(group.map((t,i)=>[family(t),oracles[i].expected]))))
    projects.push({id,domain,source_digest,primary,origin:canonical([domain,generator,seed]),
      behavior,tasks:group,oracles})
  }
  return {tasks_digest,projects,tasks,answers}
}

export function quality({tasks_digest,projects,tasks,answers}) {
  const families={}
  for (const [name,group] of Map.groupBy(tasks,family)) {
    const counts=frequencies(group,t=>canonical(answers.get(t.task_id).expected))
    families[name]={tasks:group.length,level:level(group[0]),
      instructions:new Set(group.map(t=>t.instruction)).size,
      templates:new Set(group.map(template)).size,
      distinctAnswers:Object.keys(counts).length,majorityCount:Math.max(...Object.values(counts))}
  }
  const duplicates={}
  for (const key of ['primary','origin','behavior']) {
    duplicates[key]=[...Map.groupBy(projects,p=>p[key]).values()].filter(g=>g.length>1).map(g=>g.map(p=>p.id))
  }
  return {tasks_digest,projects:projects.length,tasks:tasks.length,domains:frequencies(tasks,t=>t.domain),
    levels:frequencies(tasks,level),constantFamilies:Object.keys(families).filter(k=>families[k].distinctAnswers===1),
    duplicates,families}
}
if (import.meta.main) {
  const [root,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: read-quality.mjs DATASET NEW_REPORT')
  const report=quality(dataset(root))
  writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log(report.domains,report.levels,report.constantFamilies,report.duplicates)
}
