import { nativeTools, reportTool } from './selection.js'
import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from '../storage/task-events.js'
import { ToolCatalog, type SchemaTool } from './catalog.js'

export interface RunContext {
  db: DatabaseSync
  workspace: string
  taskId: string
  runId: string
  currentPermissions: () => ReadonlySet<string>
  permitsCall?: (id: string) => boolean
}

export function defaultRunPermissions(): ReadonlySet<string> {
  return new Set([...Object.values(nativeTools).map(tool => tool.permission), reportTool.permission])
}

export function dispatcherForRun(db: DatabaseSync, workspace: string, runId: string): ToolDispatcher {
  const row = db.prepare('SELECT s.task_id FROM runs r JOIN steps s ON s.id=r.step_id WHERE r.id=?').get(runId)
  if (!row) throw new Error('RUN_NOT_ACTIVE')
  return new ToolDispatcher({ db, workspace, taskId: String(row.task_id), runId, currentPermissions: defaultRunPermissions })
}

function isArguments(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Each dispatcher belongs to one Run. No model argument can override its identity.
export class ToolDispatcher {
  private readonly catalog = new ToolCatalog()

  constructor(readonly context: RunContext) {}

  assertActive(signal?: AbortSignal): void {
    const { db, workspace, taskId, runId } = this.context
    if (signal?.aborted || !db.prepare(`SELECT 1 FROM runs r JOIN steps s ON s.id = r.step_id
      JOIN tasks t ON t.id = s.task_id WHERE r.id = ? AND r.status = 'running'
      AND t.id = ? AND t.workspace = ? AND t.status = 'running'`).get(runId, taskId, workspace)) {
      throw new Error('RUN_NOT_ACTIVE')
    }
  }

  register<Result>(definition: SchemaTool<Result>) {
    const tool = this.catalog.registerSchema(definition)
    const { db, taskId, runId, currentPermissions } = this.context
    return {
      description: tool.description,
      parameters: tool.parameters,
      dispatch: (callId: string, input: unknown, signal?: AbortSignal) => {
        this.assertActive(signal)
        if (this.context.permitsCall && !this.context.permitsCall(tool.id)) {
          appendTaskEvent(db, taskId, 'tool.blocked', JSON.stringify({ runId, callId, tool: tool.id, reason: 'TOOL_NOT_OFFERED' }))
          throw new Error('TOOL_NOT_OFFERED')
        }
        if (!isArguments(input)) throw new Error('INVALID_TOOL_ARGUMENT')
        const active = this.catalog.assertExecutable(tool.id, input, currentPermissions, 'local')
        if (active !== tool) throw new Error('TOOL_NOT_FOUND')
        appendTaskEvent(db, taskId, 'tool.dispatched', JSON.stringify({ runId, callId, tool: tool.id }))
        return tool.execute(input, signal)
      },
    }
  }
}
