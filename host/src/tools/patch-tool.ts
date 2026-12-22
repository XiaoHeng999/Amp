import { trainingRate } from './patch-policy.js'
import { checkStop,stopCheck } from './patch-check-tool.js'
import { currentCheck } from './patch-check.js'
import { hasPreview } from './preview-tool.js'
import { nativeTools } from './selection.js'
import { canReadPlanFile, workScope } from '../conversations/plans.js'
import type { ToolDispatcher } from './dispatcher.js'
import { verifyPatchBase } from './patch-base.js'
import { replaceUnique } from './patch-edit.js'
import { currentPatch, storePatch } from './patch-store.js'

export function registerPatch(dispatcher: ToolDispatcher) {
  const ctx=dispatcher.context
  function checkTarget(path:string) {
    const scope=workScope(ctx.db,ctx.taskId)
    if (!scope?.patchDraft || scope.blocked || scope.target!==path || !canReadPlanFile(scope,path)) throw new Error('OUTSIDE_PLAN')
    if(scope.checkId && !ctx.currentPermissions().has('workspace.check')) throw new Error('TOOL_FORBIDDEN')
    if(checkStop(dispatcher)) throw new Error(checkStop(dispatcher))
    return scope.checkId
  }
  return dispatcher.register({
    ...nativeTools.propose_patch,environment:'local',
    description:'Draft one literal replacement in the target. Use the digest from read_file and a unique exact old_text. No write or approval.',
    parameters:{
      type:'object',required:['path','base_digest','old_text','new_text'],additionalProperties:false,
      properties:{
        path:{type:'string',minLength:1,maxLength:400},
        base_digest:{type:'string',pattern:'^[a-f0-9]{64}$'},
        old_text:{type:'string',minLength:1,maxLength:32768},
        new_text:{type:'string',maxLength:32768},
      },
    },
    async execute({path,base_digest,old_text,new_text},signal) {
      if (typeof path!=='string' || typeof base_digest!=='string' || typeof old_text!=='string' || typeof new_text!=='string') {
        throw new Error('INVALID_TOOL_ARGUMENT')
      }
      const checkId=checkTarget(path)
      const head=currentPatch(ctx)
      if(head && checkId && head.runId===ctx.runId) {
        const receipt=currentCheck(ctx)
        if(!receipt || receipt.passed) throw new Error('PATCH_CHECK_REQUIRED')
        if(receipt.attempt>=trainingRate.maxAttempts) stopCheck(dispatcher,'CHECK_ATTEMPTS_EXHAUSTED')
      } else if(head && !hasPreview(dispatcher,head.candidateId)) throw new Error('PATCH_PREVIEW_REQUIRED')
      const original=await verifyPatchBase(dispatcher,path,base_digest,signal)
      if(checkTarget(path)!==checkId) throw new Error('OUTSIDE_PLAN')
      const proposed=replaceUnique(original,old_text,new_text)
      const auto=workScope(ctx.db,ctx.taskId)?.submitForApproval
      const proceed=!!(checkId || auto)
      try {
        const candidate=storePatch(ctx,path,original,proposed,head?.candidateId??null,proceed)
        const content=checkId ? {check_id:checkId,candidate_version:candidate.version} : auto?{candidate_version:candidate.version}:candidate
        return {content:JSON.stringify(content),details:candidate,terminate:!proceed}
      } catch(error) {
        if(checkId && head?.runId===ctx.runId && error instanceof Error && error.message==='DUPLICATE_CANDIDATE')
          stopCheck(dispatcher,'REPEATED_FAILED_PROPOSAL')
        throw error
      }
    },
  })
}
