import {join} from 'node:path'
import {loadPackage} from './recovery-quality.mjs'
import {openPcb} from './pcb-session.mjs'
import {splits} from './agent-prompts.mjs'
import {pcbControl} from './native-controls.mjs'
import {writeBatch} from './model-pairs.mjs'

export async function collectPcb(base,out) {
  const rows=[]
  for (const split of splits) {
    const root=join(base,split)
    const groups=loadPackage(root).groups.filter(g=>g.entry.domain==='pcb')
    if (!groups.length) throw Error('EMPTY_PCB_SPLIT')
    for (const group of groups) {
      const {id,domain,task}=group.entry
      rows.push(await pcbControl({id,domain,split,source:task.sourceDigest},
        ()=>openPcb(root,group,split,{mode:'full'})))
    }
  }
  return writeBatch(out,'controls','amp.native.control.v1',rows,{trials:rows.length*3})
}
if (import.meta.main) console.log(await collectPcb(...process.argv.slice(2)))
