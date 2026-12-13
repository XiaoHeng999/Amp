import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { createTask } from '../host/dist/src/tasks/task-service.js'
import { startRun, recoverInterruptedRuns } from '../host/dist/src/tasks/resume-service.js'
import {
  claimTarget,
  preflightAction,
  proposeAction,
  recordIntent,
  writeApprovedAction,
  approveAction,
  getAction,
} from '../host/dist/src/tools/actions.js'
import { recoverActions } from '../host/dist/src/tools/recover-actions.js'

const [, file, mode, count, initial] = process.argv
const points = ['transaction', 'pending', 'intent', 'written', 'completed']
if (mode === 'child') {
  const dir = count
  const db = openDatabase(dir)
  function stop(point) {
    if (point !== initial) return
    writeFileSync(join(dir, 'hit'), point)
    process.kill(process.pid, 'SIGKILL')
  }
  const { taskId } = createTask(db, dir, 'id', 'write', () => stop('transaction'))
  const run = startRun(db, dir, taskId, 'fixture')
  const action = proposeAction(
    db,
    dir,
    run.runId,
    'target',
    Buffer.from('new'),
    'owner',
    new Date(Date.now() + 60000).toISOString(),
  )
  stop('pending')
  if (initial === 'completed') {
    approveAction(db, dir, action.id, 'owner')
    stop('completed')
  }
  claimTarget(db, action)
  preflightAction(db, dir, action)
  const intent = recordIntent(db, dir, action)
  stop('intent')
  writeApprovedAction(dir, intent)
  stop('written')
  throw Error('missed injection')
}
let seed = Number(initial)
const results = []
for (let i = 0; i < Number(count); i++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  const point = points[i < points.length ? i : seed % points.length]
  const dir = mkdtempSync(join(tmpdir(), 'amp-crash-'))
  writeFileSync(join(dir, 'target'), 'old')
  const child = spawnSync(process.execPath, [file, 'child', dir, point], { timeout: 10000, encoding: 'utf8' })
  assert.equal(child.signal, 'SIGKILL', child.stderr)
  assert.equal(readFileSync(join(dir, 'hit'), 'utf8'), point)
  for (let reopen = 0; reopen < 2; reopen++) {
    const db = openDatabase(dir)
    try {
      recoverActions(db)
      recoverInterruptedRuns(db)
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
      if (point === 'transaction') {
        if (!reopen) assert.equal(db.prepare('SELECT count(*) n FROM tasks').get().n, 0)
        createTask(db, dir, 'id', 'write')
        assert.equal(db.prepare('SELECT count(*) n FROM task_events').get().n, 1)
      } else {
        const { id } = db.prepare('SELECT id FROM actions').get()
        const action = getAction(db, dir, id)
        const done = ['written', 'completed'].includes(point)
        assert.equal(action.status, done ? 'completed' : point === 'intent' ? 'verify' : 'pending')
        assert.equal(action.attemptCount, point === 'pending' ? 0 : 1)
        if (done) approveAction(db, dir, id, 'owner')
        assert.equal(db.prepare('SELECT count(*) n FROM artifacts').get().n, Number(done))
        assert.equal(readFileSync(join(dir, 'target'), 'utf8'), done ? 'new' : 'old')
      }
    } finally {
      db.close()
    }
  }
  results.push(point)
  rmSync(dir, { recursive: true })
}
const counts = Object.fromEntries(points.map((p) => [p, results.filter((x) => x === p).length]))
console.log(counts)
writeFileSync(
  join(process.env.AMP_EVAL_EVIDENCE, 'recovery.json'),
  JSON.stringify({ seed: initial, counts }, null, 2),
)
