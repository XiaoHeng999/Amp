import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { openDatabase } from '../src/storage/database.js'
import { saveBytes } from '../src/storage/snapshots.js'
import { createReleaseBackup, restoreReleaseBackup } from '../src/storage/release-backup.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { approveAction, proposeAction } from '../src/tools/actions.js'
import { listArtifacts } from '../src/storage/artifacts.js'

await test('09.07 backup contains an exact referenced snapshot with its digest', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-backup-'))
  try {
    const db = openDatabase(dir)
    const snapshot = saveBytes(db, Buffer.from('historical bytes'))
    const backupDir = join(dir, 'backup')
    await createReleaseBackup(db, backupDir)
    const copy = openDatabase(backupDir)
    const row = copy.prepare('SELECT content FROM snapshots WHERE id = ?').get(snapshot.id)
    assert.ok(row?.content instanceof Uint8Array)
    assert.deepEqual(Buffer.from(row.content), Buffer.from('historical bytes'))
    copy.close()
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('release CLI backs up and restores separate directories', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-release-cli-'))
  try {
    const source = join(dir, 'source')
    mkdirSync(source)
    const db = openDatabase(source)
    const { taskId } = createTask(db, source, 'request', 'cli task')
    db.close()
    const cli = new URL('../src/release-cli.js', import.meta.url)
    execFileSync(process.execPath, [fileURLToPath(cli), 'backup', source, join(dir, 'backup')])
    execFileSync(process.execPath, [fileURLToPath(cli), 'restore', join(dir, 'backup'), join(dir, 'restored')])
    const restored = openDatabase(join(dir, 'restored'))
    assert.equal(restored.prepare('SELECT goal FROM tasks WHERE id = ?').get(taskId)?.goal, 'cli task')
    restored.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('09.08 migrated backup keeps pending approval and historical artifact usable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-upgrade-'))
  try {
    const source = join(dir, 'source')
    mkdirSync(source)
    const db = openDatabase(source)
    const { taskId } = createTask(db, source, 'request', 'edit')
    const firstRun = startRun(db, source, taskId, 'first')
    const first = proposeAction(db, source, firstRun.runId, 'old.txt', Buffer.from('history'), 'alice', new Date(Date.now() + 60000).toISOString())
    approveAction(db, source, first.id, 'alice')
    const secondRun = startRun(db, source, taskId, 'second')
    const pending = proposeAction(db, source, secondRun.runId, 'new.txt', Buffer.from('new'), 'alice', new Date(Date.now() + 60000).toISOString())
    const backupDir = join(dir, 'backup')
    await createReleaseBackup(db, backupDir)
    db.close()
    const copy = new DatabaseSync(join(backupDir, 'amp.sqlite'))
    copy.exec('DROP TABLE coding_change_sources; DROP TABLE page_requirements')
    copy.prepare('DELETE FROM schema_migrations WHERE version = 38').run()
    copy.close()
    const restored = await restoreReleaseBackup(backupDir, join(dir, 'restored'))
    assert.equal(restored.prepare('SELECT 1 FROM schema_migrations WHERE version = 38').get()?.['1'], 1)
    assert.equal(listArtifacts(restored, taskId).length, 1)
    assert.equal(approveAction(restored, source, pending.id, 'alice').status, 'completed')
    restored.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('09.10 restore marks an approval with a missing snapshot for verification', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-missing-backup-'))
  try {
    const source = join(dir, 'source')
    mkdirSync(source)
    writeFileSync(join(source, 'target.txt'), 'before')
    const db = openDatabase(source)
    const { taskId } = createTask(db, source, 'request', 'edit')
    const run = startRun(db, source, taskId, 'fixture')
    const action = proposeAction(db, source, run.runId, 'target.txt', Buffer.from('after'), 'alice', new Date(Date.now() + 60000).toISOString())
    const backupDir = join(dir, 'backup')
    await createReleaseBackup(db, backupDir)
    db.close()
    const copy = openDatabase(backupDir)
    copy.exec('PRAGMA foreign_keys = OFF')
    copy.prepare('DELETE FROM snapshots WHERE id = ?').run(action.proposed.id)
    copy.close()
    const restored = await restoreReleaseBackup(backupDir, join(dir, 'restored'))
    assert.equal(restored.prepare('SELECT status FROM actions WHERE id = ?').get(action.id)?.status, 'verify')
    assert.throws(() => approveAction(restored, source, action.id, 'alice'), /MISSING_SNAPSHOT/)
    restored.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('09.09 restore preserves task ID and historical bytes in another data directory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-restore-'))
  try {
    const source = join(dir, 'source')
    mkdirSync(source)
    const db = openDatabase(source)
    const { taskId } = createTask(db, source, 'request', 'historical goal')
    const snapshot = saveBytes(db, Buffer.from([0, 1, 2, 255]))
    const backupDir = join(dir, 'backup')
    await createReleaseBackup(db, backupDir)
    db.close()
    const restored = await restoreReleaseBackup(backupDir, join(dir, 'restored'))
    const row = restored.prepare('SELECT id, goal FROM tasks WHERE id = ?').get(taskId)
    assert.equal(row?.id, taskId)
    assert.equal(row.goal, 'historical goal')
    const bytes = restored.prepare('SELECT content FROM snapshots WHERE id = ?').get(snapshot.id)?.content
    assert.ok(bytes instanceof Uint8Array)
    assert.deepEqual(Buffer.from(bytes), Buffer.from([0, 1, 2, 255]))
    restored.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
