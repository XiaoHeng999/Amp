import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { saveMemory, getMemory, listMemories, deleteMemory } from '../src/tasks/memory.js'
import { startRun } from '../src/tasks/resume-service.js'
import { buildModelContext } from '../src/tasks/model-context.js'

await test('07.16 memory persists source task and workspace scope', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-memory-'))
  let db = openDatabase(root)
  try {
    const task = createTask(db, root, 'memory-source', '记住偏好')
    const memory = saveMemory(db, root, task.taskId, '输出简明')
    db.close()
    db = openDatabase(root)
    assert.deepEqual(getMemory(db, root, memory.id), memory)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.18 deleted memory is absent from a new Run context', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-memory-delete-'))
  const db = openDatabase(root)
  try {
    const task = createTask(db, root, 'memory-delete', '新任务')
    const memory = saveMemory(db, root, task.taskId, '不要再使用这条偏好')
    assert.equal(deleteMemory(db, root, memory.id), true)
    assert.equal(getMemory(db, root, memory.id), null)
    const run = startRun(db, root, task.taskId, 'after-delete')
    assert.doesNotMatch(buildModelContext(db, root, run.runId), /不要再使用这条偏好/)
    assert.equal(deleteMemory(db, root, memory.id), false)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.17 reusable memory is visible only within its workspace', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-memory-scope-'))
  const db = openDatabase(root)
  try {
    const task = createTask(db, root, 'memory-scope', '记住偏好')
    saveMemory(db, root, task.taskId, '首选中文')
    assert.equal(listMemories(db, root).length, 1)
    assert.deepEqual(listMemories(db, '/different-workspace'), [])
    const run = startRun(db, root, task.taskId, 'memory')
    assert.match(buildModelContext(db, root, run.runId), /首选中文/)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})
