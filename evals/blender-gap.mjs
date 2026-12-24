import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {compositeSuite} from './blender-composite-session.mjs'
import {spatialRetry} from './blender-controls.mjs'
import {gapControl} from './gap-controls.mjs'
import {requireGap} from './control-gaps.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {writeBatch} from './model-pairs.mjs'

const faults=[['plan_spatial_edit','INVALID_ARGUMENT','meters'],['plan_material_edit','UNKNOWN_TOOL'],
  ['execute_plan','APPROVAL_REQUIRED'],['verify_candidate','GEOMETRY_MISMATCH']]

export async function sceneRetry({initial,step},retry) {
  let first=true
  await spatialRetry({initial,async step(request) {
    if (retry&&first&&request.name==='plan_spatial_edit') {
      first=false
      const {object,meters}=request.args
      await step({...request,args:{...request.args,meters:meters.slice(0,2)}})
      await step({op:'call',name:'plan_material_edit',args:{object,slot:0,rgb:[0,0,0],space:'srgb'}})
      const plan=await step(request)
      await step({op:'call',name:'execute_plan',args:{revision:plan.revision}})
      return plan
    }
    return step(request)
  }},retry)
}

export function blenderCase(report,base,seed) {
  const patterns=faults.map(f=>requireGap(report,'blender',...f))
  const rgb=[0.15,0.35+(seed%3)*0.15,0.75]
  const suite=compositeSuite(base,rgb)
  const task=suite.tasks().find(t=>t.provenance.seed===seed)
  if (!task) throw Error('UNKNOWN_SCENE')
  const {sourceDigest:source}=JSON.parse(readFileSync(join(base,seed+'-direct','task.json')))
  const meta={id:'blender-gap-'+seed,domain:'blender',split:'dev',seed,rgb,source,patterns,gaps:fingerprint(report)}
  return gapControl(meta,()=>suite.create(task.id,{mode:'full'}),sceneRetry,
    [...faults.map(f=>f[1]),'MATERIAL_MISMATCH'])
}

export async function generateBlender(report,base,out) {
  const rows=[]
  for (const {provenance} of compositeSuite(base).tasks()) rows.push(await blenderCase(report,base,provenance.seed))
  return writeBatch(out,'controls','amp.gap.control.v1',rows,{trials:rows.length*3})
}
if (import.meta.main) {
  const [file,base,out]=process.argv.slice(2)
  console.log(await generateBlender(JSON.parse(readFileSync(file)),base,out))
}
