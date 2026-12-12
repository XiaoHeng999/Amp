import type { DatabaseSync } from 'node:sqlite'

export interface RunDiagnosis {
  taskId: string
  stepId: string
  runId: string
  status: string
  result: string | null
  stopReason: string | null
  modelProvider: string | null
  modelId: string | null
  actionIds: string[]
}

export function getRunDiagnosis(db: DatabaseSync, workspace: string, runId: string): RunDiagnosis | null {
  const row = db.prepare(`SELECT t.id AS task_id, s.id AS step_id, r.status, r.result,
    r.stop_reason, r.model_provider, r.model_id FROM runs r
    JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
    WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
  if (!row) return null
  const actions = db.prepare('SELECT id FROM actions WHERE run_id = ? OR execution_run_id = ? ORDER BY rowid').all(runId, runId)
  return {
    taskId: String(row.task_id), stepId: String(row.step_id), runId,
    status: String(row.status), result: row.result === null ? null : String(row.result),
    stopReason: row.stop_reason === null ? null : String(row.stop_reason),
    modelProvider: row.model_provider === null ? null : String(row.model_provider),
    modelId: row.model_id === null ? null : String(row.model_id),
    actionIds: actions.map(action => String(action.id)),
  }
}

export interface RunUsage {
  runId: string
  inputTokens: number
  outputTokens: number
  totalTokens: number
  durationMs: number | null
}

export function getRunUsage(db: DatabaseSync, workspace: string, runId: string): RunUsage | null {
  const row = db.prepare(`SELECT r.input_tokens, r.output_tokens, r.started_at, r.ended_at FROM runs r
    JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
    WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
  if (!row) return null
  const inputTokens = Number(row.input_tokens)
  const outputTokens = Number(row.output_tokens)
  const start = typeof row.started_at === 'string' ? Date.parse(row.started_at) : NaN
  const end = typeof row.ended_at === 'string' ? Date.parse(row.ended_at) : NaN
  return { runId, inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
    durationMs: Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : null }
}

export function exportRunDiagnosis(db: DatabaseSync, workspace: string, runId: string): string | null {
  const diagnosis = getRunDiagnosis(db, workspace, runId)
  const usage = getRunUsage(db, workspace, runId)
  if (!diagnosis || !usage) return null
  const safeCode = (value: string | null): string | null => value && /^[a-zA-Z_]{1,64}$/.test(value) ? value : null
  return JSON.stringify({ schemaVersion: 1, diagnosis: {
    taskId: diagnosis.taskId, stepId: diagnosis.stepId, runId: diagnosis.runId,
    status: safeCode(diagnosis.status), result: safeCode(diagnosis.result),
    stopReason: safeCode(diagnosis.stopReason), actionIds: diagnosis.actionIds,
  }, usage })
}
