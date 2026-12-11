import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from './storage/task-events.js'
import { readWorkspaceFile } from './tools/file-tools.js'

function argument(params: unknown, key: string): string {
  if (typeof params !== 'object' || params === null) throw new Error('INVALID_TOOL_ARGUMENT')
  const value: unknown = (params as Record<string, unknown>)[key]
  if (typeof value !== 'string') throw new Error('INVALID_TOOL_ARGUMENT')
  return value
}

export function piReadTool(db: DatabaseSync, workspace: string, taskId: string, runId: string): AgentTool {
  return {
    name: 'read_file', label: 'Read workspace file', description: 'Read a UTF-8 file in the authorized workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    execute(_id, params) {
      const path = argument(params, 'path')
      const bytes = readWorkspaceFile(workspace, path)
      appendTaskEvent(db, taskId, 'tool.read', `Run ${runId} 读取 ${path}`)
      return Promise.resolve({ content: [{ type: 'text' as const, text: bytes.toString('utf8') }], details: { runId, path } })
    },
  }
}
