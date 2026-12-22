import { rememberPatchBase } from './patch-base.js'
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
      ? 'Read a UTF-8 file. For a fragment provide both start_line and end_line (1-based, inclusive, within file). Use summary=true alone with path for metadata only. Full reads and fragments return at most 32 KiB. For larger files up to 512 KiB use summary or ranges. Digest is SHA-256 of the whole file.'
      : gate ? 'Read one UTF-8 input.' : 'Read a UTF-8 file in the authorized workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' },
      ...(explore ? { start_line: line, end_line: line, summary: { type: 'boolean' } } : {}) }, required: ['path'], additionalProperties: false },
    async execute({ path, start_line: start, end_line: end, summary = false }, signal) {
      if (typeof path !== 'string') throw new Error('INVALID_TOOL_ARGUMENT')
      const scope = checkScope(path)
      const patch = !gate && scope?.patchDraft && scope.target===path
      const range = start !== undefined || end !== undefined
      if ((summary && range) || ((range || summary) && (!explore || !scope?.readRoots.length))) {
        throw new Error('INVALID_TOOL_ARGUMENT')
      }
      const source = scope ? await readSource(workspace, path, !patch && (range || summary) ? 'inspect' : undefined) : null
      if (source) {
        dispatcher.assertActive(signal)
        if (!currentPermissions().has(permission)) throw new Error('TOOL_FORBIDDEN')
        const current = checkScope(path)
        if (!current || ((range || summary) && !current.readRoots.length)) throw new Error('OUTSIDE_PLAN')
        if (range || summary) {
          const {text,bytes,digest} = source
          const ends = lineEnds(text)
          const metadata = { path, bytes, digest, total_lines: ends.length, endsWithNewline: /[\r\n]$/.test(text) }
          if (summary) {
            if (patch) rememberPatchBase(dispatcher,path,digest)
            appendTaskEvent(db, taskId, 'tool.read_summary', JSON.stringify({ runId, path }))
            return { content: JSON.stringify(metadata), details: { runId, path } }
          }
          if (typeof start !== 'number' || typeof end !== 'number' || end < start) throw new Error('INVALID_LINE_RANGE')
          if (end > ends.length) throw new Error('INVALID_LINE_RANGE')
          if (patch) rememberPatchBase(dispatcher,path,digest)
          const fragment = text.slice(ends[start - 2] ?? 0, ends[end - 1])
          if (Buffer.byteLength(fragment)>32768) throw new Error('FRAGMENT_TOO_LARGE')
          const content = JSON.stringify({ ...metadata, start_line: start, end_line: end, truncated: start > 1 || end < ends.length, text: fragment })
          appendTaskEvent(db, taskId, 'tool.read_range', JSON.stringify({ runId, path, start, end }))
          return { content, details: { runId, path } }
        }
      }
      const text = source?.text ?? readWorkspaceFile(workspace, path).toString('utf8')
      if (patch && source) rememberPatchBase(dispatcher,path,source.digest,true)
      appendTaskEvent(db, taskId, 'tool.read', `Run ${runId} 读取 ${path}`)
      gate?.recordRead(path)
      const content = scope || gate ? JSON.stringify({ path, text, ...(patch ? {digest:source?.digest} : {}), endsWithNewline: text.endsWith('\n') }) : text
      return { content, details: { runId, path } }
    },
  })
}
