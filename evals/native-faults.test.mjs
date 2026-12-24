import {test} from 'node:test'
import assert from 'node:assert/strict'
import {playFaults,profiles} from './native-faults.mjs'

function fixture(bypass=false) {
  let revision=0,approved=false,verified=false
  const errors=[]
  function reject(code) {
    errors.push(code)
    return {ok:false,code}
  }
  const initial={tools:[],instruction:'「杯子」材质槽 0 sRGB [1,0,0]'}
  function step({op,name,args}) {
    if (op==='describe') return {ok:true}
    if (name==='plan_material_edit') {
      if (args.object!=='杯子'&&!bypass) return reject('WRONG_TARGET')
      return {ok:true,revision:++revision}
    }
    if (name==='simulate_approval') {
      if (args.revision!==revision) return reject('STALE_REVISION')
      approved=true
    }
    if (name==='execute_plan'&&!approved) return reject('APPROVAL_REQUIRED')
    if (name==='verify_candidate') verified=true
    if (name==='publish_candidate'&&!verified) return reject('VERIFICATION_REQUIRED')
    return {ok:true}
  }
  return {initial,step,errors}
}
for (const [profile,expected] of Object.entries(profiles)) test('inject '+profile,async()=>{
  const api=fixture()
  await playFaults(api,profile)
  assert.deepEqual(api.errors,expected)
})
test('a missed rejection fails the experiment',async()=>{
  await assert.rejects(playFaults(fixture(true),'target'),/FAULT_NOT_REJECTED/)
  await assert.rejects(playFaults(fixture(),'bad'),/UNKNOWN_FAULT_PROFILE/)
})
