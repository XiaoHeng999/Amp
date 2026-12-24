import {readFileSync} from 'node:fs'
import {syntheticSuite} from './native-synthesis.mjs'
import {playNative} from './interactive-benchmark.mjs'
import {requireGap} from './control-gaps.mjs'
import {gapControl} from './gap-controls.mjs'
import {writeBatch} from './model-pairs.mjs'
import {fingerprint} from './native-duplicates.mjs'

const faults=[['verify_candidate','CANDIDATE_REQUIRED'],['execute_plan','APPROVAL_REQUIRED'],
  ['plan_footprint_move','WRONG_TARGET']]

export async function replan({initial,step},retry) {
  let reference
  await playNative({initial,async step(request) {
    const result=await step(request)
    if (request.name==='inspect_board') reference=result.references.find(r=>!initial.instruction.includes(r))
    if (retry&&result.code==='PCB_NEW_VIOLATIONS') {
      for (const [name] of faults) {
        const args=name==='plan_footprint_move'?{reference,dxMm:1,dyMm:0}:request.args
        await step({op:'call',name,args})
      }
    }
    return result
  }},retry)
}

export function pcbCase(report,suite,task) {
  const patterns=faults.map(([tool,code])=>requireGap(report,'pcb',tool,code))
  const meta={...task,split:'dev',patterns,gaps:fingerprint(report)}
  return gapControl(meta,()=>suite.create(task.id,{mode:'full'}),replan,
    ['PCB_NEW_VIOLATIONS',...faults.map(f=>f[1])])
}

export async function generatePcb(report,base,out,seed=11,count=2) {
  const suite=syntheticSuite(seed,count)(base,'dev')
  const rows=[]
  for (const task of suite.tasks().filter(t=>t.domain==='pcb')) rows.push(await pcbCase(report,suite,task))
  if (!rows.length) throw Error('NO_PCB')
  return writeBatch(out,'controls','amp.gap.control.v1',rows,{trials:rows.length*3})
}
if (import.meta.main) {
  const [file,base,out,seed='11',count='2']=process.argv.slice(2)
  console.log(await generatePcb(JSON.parse(readFileSync(file)),base,out,Number(seed),Number(count)))
}
