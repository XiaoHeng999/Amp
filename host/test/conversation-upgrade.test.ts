import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrateThrough38, openDatabase } from '../src/storage/database.js'
import { createReleaseBackup, restoreReleaseBackup } from '../src/storage/release-backup.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun, recoverInterruptedRuns } from '../src/tasks/resume-service.js'
import { approveAction, proposeAction } from '../src/tools/actions.js'

await test('15.A01 restore v38 pending, delivered and interrupted work without changing evidence', async () => {
  const dir = mkdtempSync(join(tmpdir(),'amp-v38-'))
  const original = new DatabaseSync(join(dir,'amp.sqlite'))
  const evidence = (db: DatabaseSync) => ['tasks','actions','artifacts','snapshots','runs','task_events'].map(table =>
    db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all())
  try {
    migrateThrough38(original)
    assert.equal(original.prepare('SELECT max(version) AS n FROM schema_migrations').get()?.n,38)
    const run = (name: string) => startRun(original,dir,createTask(original,dir,name,name).taskId,'user_start')
    const propose = (name: string) => proposeAction(original,dir,run(name).runId,name,Buffer.from(name),'user',new Date(Date.now()+60000).toISOString())
    const pending = propose('pending.txt')
    approveAction(original,dir,propose('saved.txt').id,'user')
    const interrupted = run('interrupted')
    await createReleaseBackup(original,join(dir,'backup'))
    const copy = await restoreReleaseBackup(join(dir,'backup'),join(dir,'restored'))
    try {
      assert.deepEqual(evidence(copy),evidence(original))
      assert.equal(copy.prepare("SELECT count(*) n FROM file_checkpoints WHERE identity IS NULL").get()?.n,1)
      assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(),[])
      recoverInterruptedRuns(copy)
      assert.equal(copy.prepare('SELECT status FROM runs WHERE id=?').get(interrupted.runId)?.status,'waiting')
      assert.equal(approveAction(copy,dir,pending.id,'user').status,'completed')
      assert.equal(copy.prepare('SELECT count(*) AS n FROM artifacts').get()?.n,2)
    } finally { copy.close() }
  } finally { original.close(); rmSync(dir,{recursive:true,force:true}) }
})

await test('15.A03 migration rolls back partial DDL and reopens cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(),'amp-migrate-'))
  try {
    const file = join(dir,'amp.sqlite')
    const db = new DatabaseSync(file)
    migrateThrough38(db)
    db.exec('CREATE TABLE messages(blocker TEXT)')
    db.close()
    assert.throws(() => openDatabase(dir),/already exists/)
    const legacy = new DatabaseSync(file)
    assert.equal(legacy.prepare("SELECT 1 FROM sqlite_master WHERE name='conversations'").get(),undefined)
    assert.equal(legacy.prepare('SELECT max(version) AS n FROM schema_migrations').get()?.n,38)
    legacy.exec('DROP TABLE messages')
    legacy.close()
    openDatabase(dir).close()
    const upgraded = openDatabase(dir)
    try {
      assert.deepEqual(upgraded.prepare('PRAGMA foreign_key_check').all(),[])
      assert.equal(upgraded.prepare('SELECT count(*) AS n FROM conversations').get()?.n,0)
      assert.equal(upgraded.prepare('SELECT count(*) AS n FROM schema_migrations WHERE version=39').get()?.n,1)
    } finally { upgraded.close() }
  } finally { rmSync(dir,{recursive:true,force:true}) }
})
