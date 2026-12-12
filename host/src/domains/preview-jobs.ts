import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { getSnapshot, saveBytes } from '../storage/snapshots.js'

export interface PreviewJob {
  id: string
  taskId: string
  projectVersion: number
  inputId: string
  input: Buffer
  parameters: Record<string, string | number | boolean | null>
  status: 'pending' | 'running' | 'completed' | 'failed'
  resultId: string | null
  error: string | null
}

export function createPreviewJob(db: DatabaseSync, taskId: string, projectVersion: number, input: Buffer, parameters: PreviewJob['parameters']): PreviewJob {
  if (!Number.isSafeInteger(projectVersion) || projectVersion < 1) throw new Error('INVALID_PROJECT_VERSION')
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(taskId)) throw new Error('TASK_NOT_FOUND')
  const snapshot = saveBytes(db, input)
  const id = randomUUID()
  db.prepare("INSERT INTO preview_jobs (id, task_id, input_id, project_version, parameters, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)").run(id, taskId, snapshot.id, projectVersion, JSON.stringify(parameters), new Date().toISOString())
  const job = getPreviewJob(db, id)
  if (!job) throw new Error('PREVIEW_JOB_NOT_FOUND')
  return job
}

export function getPreviewJob(db: DatabaseSync, id: string): PreviewJob | null {
  const row = db.prepare('SELECT * FROM preview_jobs WHERE id = ?').get(id)
  if (!row) return null
  const inputId = String(row.input_id)
  const input = getSnapshot(db, inputId)?.bytes
  if (!input) throw new Error('PREVIEW_INPUT_MISSING')
  const parameters: unknown = JSON.parse(String(row.parameters))
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) throw new Error('INVALID_PREVIEW_PARAMETERS')
  return { id, taskId: String(row.task_id), projectVersion: Number(row.project_version), inputId, input, parameters: parameters as PreviewJob['parameters'], status: row.status as PreviewJob['status'], resultId: row.result_id === null ? null : String(row.result_id), error: row.error === null ? null : String(row.error) }
}

type PreviewSummary = Pick<PreviewJob, 'id' | 'projectVersion' | 'status' | 'resultId' | 'error'>

export function listPreviewJobs(db: DatabaseSync, taskId: string): PreviewSummary[] {
  const rows = db.prepare(`SELECT id, project_version, status, result_id, error
    FROM preview_jobs WHERE task_id = ? ORDER BY created_at, rowid`).all(taskId)
  return rows.map(row => ({
    id: String(row.id),
    projectVersion: Number(row.project_version),
    status: row.status as PreviewJob['status'],
    resultId: row.result_id === null ? null : String(row.result_id),
    error: row.error === null ? null : String(row.error),
  }))
}

export async function runPreviewJob(db: DatabaseSync, id: string, render: (input: Buffer, parameters: PreviewJob['parameters']) => Promise<Buffer>): Promise<PreviewJob> {
  const job = getPreviewJob(db, id)
  if (!job) throw new Error('PREVIEW_JOB_NOT_FOUND')
  if (job.status !== 'pending') throw new Error('PREVIEW_JOB_ALREADY_STARTED')
  db.prepare("UPDATE preview_jobs SET status = 'running' WHERE id = ?").run(id)
  try {
    const bytes = await render(job.input, job.parameters)
    const result = saveBytes(db, bytes)
    db.prepare("UPDATE preview_jobs SET status = 'completed', result_id = ? WHERE id = ?").run(result.id, id)
  } catch (error) {
    db.prepare("UPDATE preview_jobs SET status = 'failed', error = ? WHERE id = ?").run(error instanceof Error ? error.message : String(error), id)
  }
  const finished = getPreviewJob(db, id)
  if (!finished) throw new Error('PREVIEW_JOB_NOT_FOUND')
  return finished
}
