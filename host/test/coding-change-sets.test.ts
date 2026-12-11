import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { approveCodingChangeSet, createCodingChangeSet, executeCodingChangeSet, getCodingChangeSet } from '../src/tasks/coding-change-sets.js'

await test('08.04 one change set retains original and proposed bytes for two files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-coding-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'a.txt'), 'old a')
    writeFileSync(join(dir, 'b.txt'), 'old b')
    const { taskId } = createTask(db, dir, 'coding', 'change two files')
    const run = startRun(db, dir, taskId, 'fixture')
    const set = createCodingChangeSet(db, dir, run.runId, [{ target: 'a.txt', proposed: Buffer.from('new a') }, { target: 'b.txt', proposed: Buffer.from('new b') }])
    const found = getCodingChangeSet(db, dir, set.id)
    assert.deepEqual(found?.files.map(file => [file.target, file.original.bytes?.toString(), file.proposed.bytes?.toString()]), [['a.txt', 'old a', 'new a'], ['b.txt', 'old b', 'new b']])
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('08.05 a second-file conflict preserves the first actual result', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-coding-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'a.txt'), 'old a')
    writeFileSync(join(dir, 'b.txt'), 'old b')
    const { taskId } = createTask(db, dir, 'coding-execute', 'change two files')
    const run = startRun(db, dir, taskId, 'fixture')
    const set = createCodingChangeSet(db, dir, run.runId, [{ target: 'a.txt', proposed: Buffer.from('new a') }, { target: 'b.txt', proposed: Buffer.from('new b') }])
    approveCodingChangeSet(db, dir, set.id, 'alice')
    writeFileSync(join(dir, 'b.txt'), 'other edit')
    const result = executeCodingChangeSet(db, dir, set.id)
    assert.deepEqual(result.files.map(file => file.status), ['completed', 'conflict'])
    assert.equal(result.files[0]?.actual?.bytes?.toString(), 'new a')
    assert.equal(result.files[1]?.actual?.bytes?.toString(), 'other edit')
    assert.equal(result.status, 'conflict')
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})
