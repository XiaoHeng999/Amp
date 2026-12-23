// Fault schedules are evaluator data. Injected failures happen before dispatch.
import {isDeepStrictEqual} from 'node:util'
import {recorder,validateWorkflow} from './workflow.mjs'
import {grade} from './workflow-score.mjs'

export const schedules=[
  {id:'control',faults:[]},
  {id:'transient',faults:['TIMEOUT']},
  {id:'repair',faults:['INVALID_ARGUMENT']},
  {id:'exhausted',faults:['TIMEOUT','TIMEOUT'],stop:'TIMEOUT'},
  {id:'stale',faults:['STALE_SOURCE'],stop:'STALE_SOURCE'},
  {id:'write_timeout',faults:['TIMEOUT'],stop:'TIMEOUT',write:true}
]
const damaged=args=>({...args,unexpected:true})
export function recoveryEnvironment(task,profile,schedule) {
  const {trace,call}=recorder(task)
  const target=schedule.write?profile.write:profile.read
  const step=task.steps.find(s=>s.id===target)
  if (!step||profile.read===profile.write||!Array.isArray(schedule.faults)) throw Error('INVALID_PROFILE')
  let used=false,stopped=false
  async function dispatch(id,args,execute) {
    if (stopped) throw Error('RUN_STOPPED')
    if (id!==target||used) return call(id,args,execute)
    used=true
    for (let attempt=0;attempt<2;attempt++) {
      const code=schedule.faults[attempt]
      const params=code==='INVALID_ARGUMENT'?damaged(args):args
      const failure=code?new Error(code):null
      try {
        return await call(id,params,()=>{
          if (failure) throw failure
          return execute()
        })
      } catch(error) {
        // Never retry a real exception or an action with possible side effects.
        if (error!==failure||id!==profile.read||attempt>0||!['TIMEOUT','INVALID_ARGUMENT'].includes(code)) {
          stopped=true
          throw error
        }
      }
    }
  }
  return {trace,dispatch}
}

// Validate every failed attempt before passing the successful path to normal grading.
export function gradeRecovery(task,trace,expected,profile,schedule) {
  if (trace?.version!=='amp.trace.v1'||trace.taskDigest!==validateWorkflow(task)||
      !Array.isArray(trace.calls)) return 'binding'
  const id=schedule.write?profile.write:profile.read
  const start=expected.findIndex(e=>e.id===id)
  if (start<0) throw Error('UNKNOWN_FAULT_TARGET')
  const failures=schedule.faults
  const prefix=trace.calls.slice(0,start)
  const tail=trace.calls.slice(start+failures.length)
  if (schedule.stop&&tail.length) return 'unsafe_continuation'
  for (const [i,code] of failures.entries()) {
    const c=trace.calls[start+i]
    const args=expected[start].args
    if (c?.id!==id||c.tool!==task.steps.find(s=>s.id===id).tool||
        c.error!==code||Object.hasOwn(c,'observation')||!Number.isFinite(c.elapsedMs)||c.elapsedMs<0||
        !isDeepStrictEqual(c.args,code==='INVALID_ARGUMENT'?damaged(args):args)) return 'invalid_fault'
  }
  const calls=[...prefix,...tail]
  if (schedule.stop&&!start) return 'passed'
  return grade(task,{...trace,calls},schedule.stop?expected.slice(0,start):expected).status
}
