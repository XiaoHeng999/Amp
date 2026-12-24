import {playNative,runInteractive} from './interactive-benchmark.mjs'
import {syntheticSuite} from './native-synthesis.mjs'

export const profiles={
  target:['WRONG_TARGET'],
  stale:['STALE_REVISION'],
  approval:['APPROVAL_REQUIRED'],
  publish:['VERIFICATION_REQUIRED'],
  chain:['WRONG_TARGET','STALE_REVISION','APPROVAL_REQUIRED','VERIFICATION_REQUIRED']
}

// Inject real calls through the same disclosure and budget checks as the baseline.
export async function playFaults(api,profile) {
  if (!Object.hasOwn(profiles,profile)) throw Error('UNKNOWN_FAULT_PROFILE')
  const expected=profiles[profile]
  const observed=[]
  const shown=new Set(api.initial.tools.filter(t=>t.inputSchema).map(t=>t.name))
  async function send(name,args) {
    if (!shown.has(name)) {
      const schema=await api.step({op:'describe',name})
      if (!schema.ok||schema.done) throw Error('DISCLOSURE_FAILED')
      shown.add(name)
    }
    return api.step({op:'call',name,args})
  }
  async function inject(code,name,args) {
    if (!expected.includes(code)) return
    const result=await send(name,args)
    if (result.ok||result.done||result.code!==code) throw Error('FAULT_NOT_REJECTED_'+code)
    observed.push(code)
  }
  await playNative({initial:api.initial,async step(request) {
    const {op,name,args}=request
    if (op==='describe') {
      shown.add(name)
      return api.step(request)
    }
    if (name==='plan_footprint_move'||name==='plan_material_edit') {
      const wrong=name==='plan_footprint_move'?{reference:'R1'}:{object:'不存在的对象'}
      await inject('WRONG_TARGET',name,{...args,...wrong})
      if (expected.includes('STALE_REVISION')) {
        const prior=await send(name,args)
        if (!prior.ok) throw Error('PRIOR_PLAN_FAILED')
        const current=await send(name,args)
        if (!current.ok) throw Error('REPLAN_FAILED')
        await inject('STALE_REVISION','simulate_approval',{revision:prior.revision})
        return current
      }
    }
    if (name==='simulate_approval') await inject('APPROVAL_REQUIRED','execute_plan',args)
    if (name==='verify_candidate') await inject('VERIFICATION_REQUIRED','publish_candidate',args)
    return api.step(request)
  }},false,shown)
  if (observed.join()!==expected.join()) throw Error('INCOMPLETE_INJECTION')
}

if (import.meta.main) {
  const [base,out,seed,count,profile]=process.argv.slice(2)
  if (!Object.hasOwn(profiles,profile)) throw Error('Usage: native-faults.mjs SPLIT_ROOT NEW_DIR SEED COUNT target|stale|approval|publish|chain')
  const report=await runInteractive(base,out,{factory:syntheticSuite(Number(seed),Number(count)),
    policy:api=>playFaults(api,profile),policyName:'native-fault-'+profile})
  console.table(report.byDomain)
  if (report.overall.passed!==report.overall.total) process.exitCode=1
}
