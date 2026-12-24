import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {compositeSuite} from './blender-composite-session.mjs'
import {playNative} from './interactive-benchmark.mjs'
import {nativeControl} from './native-controls.mjs'
import {writeBatch} from './model-pairs.mjs'

export async function spatialRetry({initial,step},retry) {
  await playNative({initial,async step(request) {
    if (retry&&request.name==='plan_spatial_edit'&&request.op==='call') {
      const {meters}=request.args
      const wrong={...request.args,meters:[meters[0]+0.025,...meters.slice(1)]}
      const plan=await step({...request,args:wrong})
      assert.ok(plan.ok)
      const send=name=>step({op:'call',name,args:{revision:plan.revision}})
      assert.ok((await send('simulate_approval')).ok)
      assert.ok((await send('execute_plan')).ok)
      assert.equal((await send('verify_candidate')).code,'GEOMETRY_MISMATCH')
    }
    return step(request)
  }},retry)
}

export async function collectBlender(base,out) {
  const suite=compositeSuite(base),rows=[]
  for (const {id,domain,provenance} of suite.tasks()) {
    const {sourceDigest:source}=JSON.parse(readFileSync(join(base,provenance.seed+'-direct','task.json')))
    rows.push(await nativeControl({id,domain,split:'composite',source},
      ()=>suite.create(id,{mode:'full'}),spatialRetry,'GEOMETRY_MISMATCH','VERIFICATION_REQUIRED'))
  }
  return writeBatch(out,'controls','amp.native.control.v1',rows,{trials:rows.length*3})
}
if (import.meta.main) console.log(await collectBlender(...process.argv.slice(2)))
