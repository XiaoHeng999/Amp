import {copyFileSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {describe,loadPackage,quality} from './recovery-quality.mjs'
import {save} from './recovery-suite.mjs'

export function partition(groups) {
  const seeds=[...Map.groupBy(groups,g=>g.seed).values()]
  const signature=batch=>JSON.stringify(batch.map(g=>describe(g).branch).sort())
  const parts={dev:[],test:[],confirm:[]}
  for (const group of Map.groupBy(seeds,signature).values()) {
    if (group.length<3) throw Error('INSUFFICIENT_SEEDS_PER_BRANCH')
    group.sort((a,b)=>a[0].seed-b[0].seed)
    parts.confirm.push(...group.pop())
    parts.test.push(...group.pop())
    parts.dev.push(...group.flat())
  }
  return parts
}

export function split(root,out) {
  const {groups,manifest}=loadPackage(root)
  const parts=partition(groups)
  mkdirSync(out)
  try {
    const report={parent:manifest.tasksDigest,parts:{}}
    for (const [name,items] of Object.entries(parts)) {
      const target=join(out,name)
      mkdirSync(join(target,'private'),{recursive:true})
      const sorted=items.sort((a,b)=>a.entry.id.localeCompare(b.entry.id))
      for (const {entry} of sorted) {
        const rel=join('public',entry.id)
        mkdirSync(join(target,rel),{recursive:true})
        for (const file of Object.keys(entry.files)) {
          copyFileSync(join(root,rel,file),join(target,rel,file))
        }
      }
      const lines=rows=>rows.map(r=>JSON.stringify(r)+'\n').join('')
      const tasks=lines(sorted.map(g=>g.entry)),trials=lines(sorted.flatMap(g=>g.runs))
      writeFileSync(join(target,'public/tasks.jsonl'),tasks)
      writeFileSync(join(target,'private/trials.jsonl'),trials)
      save(join(target,'manifest.json'),{version:manifest.version,tasks:sorted.length,
        trials:sorted.reduce((n,g)=>n+g.runs.length,0),tasksDigest:digest(tasks),trialsDigest:digest(trials)})
      const verified=loadPackage(target)
      report.parts[name]={...quality(verified.groups),seeds:[...new Set(items.map(g=>g.seed))].sort((a,b)=>a-b)}
    }
    save(join(out,'split.json'),report)
    return report
  } catch(error) {
    rmSync(out,{recursive:true,force:true})
    throw error
  }
}
if (import.meta.main) {
  const [root,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: recovery-split.mjs PACKAGE NEW_DIR')
  console.log(split(root,out))
}
