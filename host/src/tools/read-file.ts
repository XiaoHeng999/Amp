import { nativeTools } from './selection.js'
import { canReadPlanFile, workScope } from '../conversations/plans.js'
import { readSource } from '../conversations/project.js'
import { appendTaskEvent } from '../storage/task-events.js'
import type { proposalCheck } from '../tasks/proposal-check.js'
import type { ToolDispatcher } from './dispatcher.js'
import { readWorkspaceFile } from './file-tools.js'

// End offsets include the original terminator. A final newline creates no extra line.
function lineEnds(text: string) {
  const ends = Array.from(text.matchAll(/\r\n|[\r\n]/g), m => m.index + m[0].length)
  if (text && ends.at(-1) !== text.length) ends.push(text.length)
  return ends
}

export function registerReadFile(dispatcher: ToolDispatcher, gate?: ReturnType<typeof proposalCheck>) {
  const { db, workspace, taskId, runId, currentPermissions } = dispatcher.context
  const { id, permission } = nativeTools.read_file
  const explore = !gate && Boolean(workScope(db, taskId)?.readRoots.length)
  const line = { type: 'integer', minimum: 1, maximum: 32768 }
  function checkScope(path: string) {
    const scope = workScope(db, taskId)
    if (gate && !gate.pendingInputs.includes(path)) throw new Error('NOT_A_PENDING_INPUT')
    if (scope && !canReadPlanFile(scope, path)) throw new Error('OUTSIDE_PLAN')
    return scope
  }

  return dispatcher.register({
    id, permission, environment: 'local',
    description: explore
      ? 'Read a UTF-8 file. For a fragment provide both start_line and end_line (1-based, inclusive, within file).'
      : 'Read a UTF-8 file in the authorized workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' },
      ...(explore ? { start_line: line, end_line: line } : {}) }, required: ['path'], additionalProperties: false },
    async execute({ path, start_line: start, end_line: end }, signal) {
      if (typeof path !== 'string') throw new Error('INVALID_TOOL_ARGUMENT')
      const scope = checkScope(path)
      const range = start !== undefined || end !== undefined
      if (range && (!explore || !scope?.readRoots.length || typeof start !== 'number' || typeof end !== 'number' || end < start)) {
        throw new Error('INVALID_LINE_RANGE')
      }
      const text = scope ? (await readSource(workspace, path)).text : readWorkspaceFile(workspace, path).toString('utf8')
      if (scope) {
        dispatcher.assertActive(signal)
        if (!currentPermissions().has(permission)) throw new Error('TOOL_FORBIDDEN')
        const current = checkScope(path)
        if (!current || (range && !current.readRoots.length)) throw new Error('OUTSIDE_PLAN')
        if (typeof start === 'number' && typeof end === 'number') {
          const ends = lineEnds(text)
          if (end > ends.length) throw new Error('INVALID_LINE_RANGE')
          const fragment = text.slice(ends[start - 2] ?? 0, ends[end - 1])
          const content = JSON.stringify({ path, start_line: start, end_line: end, text: fragment })
          appendTaskEvent(db, taskId, 'tool.read_range', JSON.stringify({ runId, path, start, end }))
          return { content, details: { runId, path } }
        }
      }
      appendTaskEvent(db, taskId, 'tool.read', `Run ${runId} 读取 ${path}`)
      gate?.recordRead(path)
      const content = scope || gate ? JSON.stringify({ path, text, endsWithNewline: text.endsWith('\n') }) : text
      return { content, details: { runId, path } }
    },
  })
}
