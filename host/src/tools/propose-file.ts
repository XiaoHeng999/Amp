import { nativeTools } from './selection.js'
import { workScope } from '../conversations/plans.js'
import { projectPath } from '../conversations/project.js'
import type { proposalCheck } from '../tasks/proposal-check.js'
import { proposeAction } from './actions.js'
import type { ToolDispatcher } from './dispatcher.js'

export function registerProposal(dispatcher: ToolDispatcher, approver: string, gate?: ReturnType<typeof proposalCheck>) {
  const { db, workspace, taskId, runId, currentPermissions } = dispatcher.context
  const { id, permission } = nativeTools.propose_file
  function checkTarget(path: string) {
    const scope = workScope(db, taskId)
    if (scope?.patchDraft) throw new Error('PATCH_DRAFT_ONLY')
    if (scope) {
      if (scope.target !== path) throw new Error('OUTSIDE_PLAN')
      projectPath(workspace, path)
    }
    return scope
  }

  return dispatcher.register({
    id, permission, environment: 'local',
    description: gate ? 'Propose UTF-8 for approval. No write.' : 'Propose exact UTF-8 content for approval. This does not write the file.',
    parameters: {
      type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'], additionalProperties: false,
    },
    async execute({ path, content }, signal) {
      if (typeof path !== 'string' || typeof content !== 'string') throw new Error('INVALID_TOOL_ARGUMENT')
      const scope = checkTarget(path)
      if (gate) {
        await gate.validate(path, content, signal)
        dispatcher.assertActive(signal)
        if (!currentPermissions().has(permission)) throw new Error('TOOL_FORBIDDEN')
        if (checkTarget(path)?.target !== scope?.target) throw new Error('OUTSIDE_PLAN')
      }
      const expiresAt = new Date(Date.now() + 3600000).toISOString()
      const action = proposeAction(db, workspace, runId, path, Buffer.from(content, 'utf8'), approver, expiresAt)
      return { content: `actionId: ${action.id}; awaiting approval`, details: { actionId: action.id }, terminate: true }
    },
  })
}
