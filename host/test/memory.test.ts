import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { saveMemory, getMemory } from '../src/tasks/memory.js'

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
