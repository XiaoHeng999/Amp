import { submitPatch } from './actions.js'
import type { ToolDispatcher } from './dispatcher.js'
import { currentPatch } from './patch-store.js'
import { workScope } from '../conversations/plans.js'
import { nativeTools } from './selection.js'
import { stopCheck } from './patch-check-tool.js'

export function registerSubmit(dispatcher:ToolDispatcher,approver:string) {
  const ctx=dispatcher.context
  return dispatcher.register({
    ...nativeTools.submit_changes,environment:'local',
    description:'Submit the latest eligible candidate version for human approval. Does not write the file.',
    parameters:{type:'object',required:['candidate_version'],additionalProperties:false,
      properties:{candidate_version:{type:'integer',minimum:1}}},
    execute({candidate_version}) {
      const scope=workScope(ctx.db,ctx.taskId)
      const permissions=ctx.currentPermissions()
      if(!scope?.submitForApproval || !permissions.has('workspace.read') || !permissions.has('workspace.propose') ||
          (scope.checkId && !permissions.has('workspace.check'))) throw new Error('TOOL_FORBIDDEN')
      const draft=currentPatch(ctx)
      if(!draft || draft.version!==candidate_version || draft.runId!==ctx.runId) throw new Error('STALE_CANDIDATE')
      try {
        const action=submitPatch(ctx.db,ctx.workspace,{taskId:ctx.taskId,runId:ctx.runId,
          candidateId:draft.candidateId,version:draft.version,approver})
        return Promise.resolve({content:'Awaiting human approval.',details:{actionId:action.id},terminate:true})
      } catch(error) {
        if(error instanceof Error && ['ACTION_CONFLICT','INVALID_PATCH_SNAPSHOT'].includes(error.message)) stopCheck(dispatcher,error.message)
        throw error
      }
    },
  })
}
