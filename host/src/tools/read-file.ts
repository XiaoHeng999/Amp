import { nativeTools } from './selection.js'
import { canReadPlanFile, workScope } from '../conversations/plans.js'
import { readSource } from '../conversations/project.js'
import { appendTaskEvent } from '../storage/task-events.js'
import type { proposalCheck } from '../tasks/proposal-check.js'
import type { ToolDispatcher } from './dispatcher.js'
import { readWorkspaceFile } from './file-tools.js'

export function registerReadFile(dispatcher: ToolDispatcher, gate?: ReturnType<typeof proposalCheck>) {
  const { db, workspace, taskId, runId, currentPermissions } = dispatcher.context
  const { id, permission } = nativeTools.read_file
  function checkScope(path: string) {
    const scope = workScope(db, taskId)
    if (gate && !gate.pendingInputs.includes(path)) throw new Error('NOT_A_PENDING_INPUT')
    if (scope && !canReadPlanFile(scope, path)) throw new Error('OUTSIDE_PLAN')
    return scope
  }

  return dispatcher.register({
    id, permission, environment: 'local',
    description: 'Read a UTF-8 file in the authorized workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    async execute({ path }, signal) {
      if (typeof path !== 'string') throw new Error('INVALID_TOOL_ARGUMENT')
      const scope = checkScope(path)
      const text = scope ? (await readSource(workspace, path)).text : readWorkspaceFile(workspace, path).toString('utf8')
      if (scope) {
        dispatcher.assertActive(signal)
        if (!currentPermissions().has(permission)) throw new Error('TOOL_FORBIDDEN')
        if (!checkScope(path)) throw new Error('OUTSIDE_PLAN')
      }
      appendTaskEvent(db, taskId, 'tool.read', `Run ${runId} 读取 ${path}`)
      gate?.recordRead(path)
      const content = scope || gate ? JSON.stringify({ path, text, endsWithNewline: text.endsWith('\n') }) : text
      return { content, details: { runId, path } }
    },
  })
}
