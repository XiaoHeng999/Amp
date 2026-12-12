import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { exportRunDiagnosis, getRunDiagnosis, getRunUsage } from '../src/tasks/release-diagnostics.js'

await test('09.04 diagnosis links a failed run to its task and action without exposing task content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-diagnosis-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, dir, 'request', 'private task text')
    const run = startRun(db, dir, taskId, 'fixture')
    db.prepare("UPDATE runs SET status = 'failed', result = 'provider_timeout', model_provider = 'openai', model_id = 'sample' WHERE id = ?").run(run.runId)
    const diagnosis = getRunDiagnosis(db, dir, run.runId)
    assert.equal(diagnosis?.taskId, taskId)
    assert.equal(diagnosis?.result, 'provider_timeout')
    assert.equal(diagnosis?.modelProvider, 'openai')
    assert.equal(JSON.stringify(diagnosis).includes('private task text'), false)
    assert.equal(getRunDiagnosis(db, 'other', run.runId), null)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('09.06 diagnosis export excludes credentials and user content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-export-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, dir, 'request', 'SECRET_USER_CONTENT')
    const run = startRun(db, dir, taskId, 'SECRET_PROMPT')
    db.prepare("UPDATE runs SET model_provider = 'openai', model_id = 'sample', result = 'failed' WHERE id = ?").run(run.runId)
    const exported = exportRunDiagnosis(db, dir, run.runId)
    assert.ok(exported)
    assert.equal(exported.includes('SECRET_USER_CONTENT'), false)
    assert.equal(exported.includes('SECRET_PROMPT'), false)
    assert.equal(exported.includes('SECRET_CREDENTIAL'), false)
    const parsed: unknown = JSON.parse(exported)
    assert.ok(typeof parsed === 'object' && parsed !== null && 'diagnosis' in parsed)
    assert.ok(typeof parsed.diagnosis === 'object' && parsed.diagnosis !== null && 'runId' in parsed.diagnosis)
    assert.equal(parsed.diagnosis.runId, run.runId)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('09.05 usage totals match persisted run counters and elapsed time', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-usage-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, dir, 'request', 'goal')
    const run = startRun(db, dir, taskId, 'fixture')
    db.prepare("UPDATE runs SET input_tokens = 12, output_tokens = 7, started_at = '2026-01-01T00:00:00.000Z', ended_at = '2026-01-01T00:00:02.500Z' WHERE id = ?").run(run.runId)
    assert.deepEqual(getRunUsage(db, dir, run.runId), { runId: run.runId, inputTokens: 12, outputTokens: 7, totalTokens: 19, durationMs: 2500 })
    assert.equal(getRunUsage(db, 'other', run.runId), null)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
