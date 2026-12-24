import {join} from 'node:path'
import {loadPackage} from './recovery-quality.mjs'
import {makeTask} from './pcb-workflow-tasks.mjs'
import {openPcb} from './pcb-session.mjs'
import {openBlender} from './blender-session.mjs'
import {runInteractive} from './interactive-benchmark.mjs'
import {splits} from './agent-prompts.mjs'

// Keep the original entry ID for input resolution. Use a separate, stable episode ID.
export function variants(source,seed,count) {
  if (!Number.isSafeInteger(seed)||seed<0||!Number.isInteger(count)||count<1||count>16)
    throw Error('INVALID_SYNTHESIS_RANGE')
  const {domain,id,task}=source
  const pcb=domain==='pcb'
  if (!pcb&&!(domain==='blender'&&task.id.startsWith('B02-'))) throw Error('UNSUPPORTED_TEMPLATE')
  return Array.from({length:count},(_,index)=>{
    const slot=(seed%16+index*7)%16
    const x=slot%4,y=Math.floor(slot/4)
    const params=pcb?{dxMm:[-1,-0.5,0.5,1][x],dyMm:[-1,-0.5,0.5,1][y]}:
      {rgb:[(x+1)/5,(y+1)/5,(slot+1)/20]}
    const entry=structuredClone(source)
    if (pcb) entry.task=makeTask({...task,...params},task.sourceDigest)
    else {
      entry.task.edit.rgb=params.rgb
      entry.task.instruction=task.instruction.replace(JSON.stringify(task.edit.rgb),JSON.stringify(params.rgb))
      if (entry.task.instruction===task.instruction) throw Error('PROMPT_MISMATCH')
    }
    return {id:id+'-v'+slot,domain,entry,provenance:{generator:'native-v1',source:id,
      sourceDigest:task.sourceDigest,seed,index,params}}
  })
}

export function syntheticSuite(seed,count) {
  return (base,split)=>{
    if (!splits.includes(split)) throw Error('UNKNOWN_SPLIT')
    const root=join(base,split)
    const cases=new Map()
    for (const {entry} of loadPackage(root).groups) {
      if (entry.domain!=='pcb'&&!(entry.domain==='blender'&&entry.task.id.startsWith('B02-'))) continue
      const start=typeof seed==='function'?seed(entry,split):seed
      for (const item of variants(entry,start,count)) cases.set(item.id,item)
    }
    return {
      tasks:()=>Array.from(cases.values(),({id,domain,provenance})=>({id,domain,provenance})),
      create(id,options) {
        const item=cases.get(id)
        if (!item) throw Error('UNKNOWN_VARIANT')
        return (item.domain==='pcb'?openPcb:openBlender)(root,item,split,options)
      }
    }
  }
}

if (import.meta.main) {
  const [base,out,seed,count]=process.argv.slice(2)
  if (!count) throw Error('Usage: native-synthesis.mjs SPLIT_ROOT NEW_DIR SEED COUNT_PER_SOURCE')
  const report=await runInteractive(base,out,{factory:syntheticSuite(Number(seed),Number(count))})
  console.table(report.byDomain)
  if (report.overall.passed!==report.overall.total) process.exitCode=1
}
