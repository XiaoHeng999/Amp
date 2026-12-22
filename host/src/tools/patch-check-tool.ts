import { canReadPlanFile, workScope } from '../conversations/plans.js'
import type { ToolDispatcher } from './dispatcher.js'
import { nativeTools } from './selection.js'
import { currentPatch } from './patch-store.js'
import { checkDraft,currentCheck } from './patch-check.js'
import { trainingRate } from './patch-policy.js'

const stopped=new WeakMap<ToolDispatcher,string>()
export function checkStop(dispatcher:ToolDispatcher) { return stopped.get(dispatcher) }
export function stopCheck(dispatcher:ToolDispatcher,reason:string):never {
  stopped.set(dispatcher,reason)
  throw new Error(reason)
}

export function registerPatchCheck(dispatcher:ToolDispatcher) {
  const ctx=dispatcher.context
  return dispatcher.register({
    ...nativeTools.run_check,environment:'local',
    description:'Check this Run’s latest proposed draft using the configured data rule. No commands, writes or approval.',
    parameters:{
      type:'object',required:['check_id','candidate_version'],additionalProperties:false,
      properties:{check_id:{type:'string',enum:[trainingRate.id]},candidate_version:{type:'integer',minimum:1}},
    },
    execute({check_id,candidate_version},signal) {
      const scope=workScope(ctx.db,ctx.taskId)
      const draft=currentPatch(ctx)
      if(!scope?.patchDraft || scope.checkId!==check_id || !scope.checkId || scope.blocked ||
         !draft || draft.path!==scope.target || !canReadPlanFile(scope,draft.path)) throw new Error('OUTSIDE_PLAN')
      if(draft.runId!==ctx.runId || draft.version!==candidate_version) throw new Error('STALE_CANDIDATE')
      if(checkStop(dispatcher)) throw new Error(checkStop(dispatcher))
      if(currentCheck(ctx)) throw new Error('ALREADY_CHECKED')
      try {
        const receipt=checkDraft(ctx,draft,signal,scope.submitForApproval)
        const exhausted=!receipt.passed && receipt.attempt>=trainingRate.maxAttempts
        if(exhausted) stopped.set(dispatcher,'CHECK_ATTEMPTS_EXHAUSTED')
        const {passed,diagnostic,attempt}=receipt
        return Promise.resolve({content:JSON.stringify({...(scope.submitForApproval?{candidate_version:draft.version}:{}),passed,diagnostic,attempt,remaining:trainingRate.maxAttempts-attempt}),
          details:receipt,terminate:(passed && !scope.submitForApproval) || exhausted})
      } catch(error) {
        if(error instanceof Error && ['CHECK_UNAVAILABLE','INVALID_PATCH_SNAPSHOT','REPEATED_FAILED_PROPOSAL','CHECK_ATTEMPTS_EXHAUSTED'].includes(error.message)) {
          stopCheck(dispatcher,error.message)
        }
        throw error
      }
    },
  })
}
