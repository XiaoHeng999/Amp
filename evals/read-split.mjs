import {copyFileSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {dataset} from './read-quality.mjs'

export const keys=['id','source_digest','primary','origin','behavior']

// Union transitive matches before stratifying by domain.
export function partition(projects,seed=42,fraction=0.25) {
  if (!Number.isSafeInteger(seed)||seed<0||!(fraction>0&&fraction<1)) throw Error('INVALID_SPLIT')
  const parent=new Map(projects.map(p=>[p,p]))
  function find(p) {
    let root=p
    while (parent.get(root)!==root) root=parent.get(root)
    while (p!==root) {
      const next=parent.get(p)
      parent.set(p,root)
      p=next
    }
    return root
  }
  for (const key of keys) {
    const seen=new Map()
    for (const p of projects) {
      const other=seen.get(p[key])
      if (other) {
        if (other.domain!==p.domain) throw Error('CROSS_DOMAIN_COLLISION')
        parent.set(find(p),find(other))
      }
      seen.set(p[key],p)
    }
  }
  const groups=[...Map.groupBy(projects,find).values()]
  const dev=[],test=[]
  for (const [domain,batches] of Map.groupBy(groups,g=>g[0].domain)) {
    if (batches.length<2) throw Error('UNSPLITTABLE '+domain)
    const rank=g=>digest(JSON.stringify([seed,g.map(p=>p.id).sort()]))
    batches.sort((a,b)=>rank(a).localeCompare(rank(b)))
    const target=Math.round(batches.flat().length*fraction)
    let count=0
    for (const [i,g] of batches.entries()) {
      if (i===0||(i<batches.length-1&&Math.abs(count+g.length-target)<Math.abs(count-target))) {
        test.push(...g)
        count+=g.length
      } else dev.push(...g)
    }
  }
  const order=(a,b)=>a.id.localeCompare(b.id)
  return {dev:dev.sort(order),test:test.sort(order)}
}

export function save(root,out,projects) {
  const tasks=[],answers=[]
  for (const p of projects) {
    tasks.push(...p.tasks)
    answers.push(...p.oracles)
    for (const file of Object.keys(p.tasks[0].files)) {
      const path=join('public',p.id,file)
      mkdirSync(dirname(join(out,path)),{recursive:true})
      copyFileSync(join(root,path),join(out,path))
    }
  }
  mkdirSync(join(out,'private'))
  const lines=rows=>rows.map(r=>JSON.stringify(r)+'\n').join('')
  const manifest={version:'amp.read.v2',projects:projects.length,tasks:tasks.length,
    tasks_digest:digest(lines(tasks)),answers_digest:digest(lines(answers))}
  writeFileSync(join(out,'public/tasks.jsonl'),lines(tasks))
  writeFileSync(join(out,'private/answers.jsonl'),lines(answers))
  writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
  dataset(out)
  return {...manifest,ids:projects.map(p=>p.id)}
}

export function split(root,out,seed=42,fraction=0.25) {
  const input=dataset(root)
  const groups=partition(input.projects,seed,fraction)
  mkdirSync(out)
  try {
    const report={seed,fraction,parent:input.tasks_digest,
      dev:save(root,join(out,'dev'),groups.dev),test:save(root,join(out,'test'),groups.test)}
    writeFileSync(join(out,'split.json'),JSON.stringify(report,null,2)+'\n')
    return report
  } catch(error) {
    rmSync(out,{recursive:true,force:true})
    throw error
  }
}
if (import.meta.main) {
  const [root,out,seed='42',fraction='0.25']=process.argv.slice(2)
  if (!out) throw Error('Usage: read-split.mjs DATASET NEW_DIR [SEED] [TEST_FRACTION]')
  const {dev,test}=split(root,out,Number(seed),Number(fraction))
  console.log({dev:dev.tasks,test:test.tasks})
}
