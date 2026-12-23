import {render} from './agent-prompts.mjs'
// Evaluator selects a single task. Only mount the newly created directory.
import {mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {loadPackage} from './recovery-quality.mjs'
import {save} from './recovery-suite.mjs'

export function stage(root,id,out,split='dev') {
  const {groups}=loadPackage(root)
  const entry=groups.find(g=>g.entry.id===id)?.entry
  if (!entry) throw Error('UNKNOWN_TASK')
  const request={instruction:render(entry,split),files:Object.keys(entry.files).sort(),
    allowedTools:[...new Set(entry.task.steps.map(s=>s.tool))].sort()}
  mkdirSync(out)
  try {
    for (const file of request.files) {
      const data=readFileSync(join(root,'public',id,file))
      if (digest(data)!==entry.files[file]) throw Error('SOURCE_CHANGED')
      writeFileSync(join(out,file),data,{flag:'wx'})
    }
    save(join(out,'request.json'),request)
    return request
  } catch(error) {
    rmSync(out,{recursive:true,force:true})
    throw error
  }
}
if (import.meta.main) {
  const [root,id,out,split]=process.argv.slice(2)
  if (!out) throw Error('Usage: recovery-trial.mjs PACKAGE TASK_ID NEW_DIR [dev|test|confirm]')
  stage(root,id,out,split)
}
