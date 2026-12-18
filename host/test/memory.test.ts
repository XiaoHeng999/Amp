import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { saveMemory, getMemory, listMemories, deleteMemory, memoryLines } from '../src/tasks/memory.js'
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

await test('16.12 recall prioritizes the current task, matches Chinese and English and skips stale data',t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-recall-'))
  const db=openDatabase(root)
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true})})
  const task=createTask(db,root,'current','生成训练报告 ResNet')
  const prior=createTask(db,root,'prior','模型训练')
  const other=createTask(db,root,'other','制作海报')
  const foreign=createTask(db,'elsewhere','foreign','训练')
  saveMemory(db,root,prior.taskId,'记录准确率')
  saveMemory(db,root,other.taskId,'resnet 版本 A')
  saveMemory(db,root,other.taskId,'海报背景为蓝色')
  saveMemory(db,'elsewhere',foreign.taskId,'训练机密')
  saveMemory(db,root,task.taskId,'仅用中文')
  saveMemory(db,root,task.taskId,'仅用中文')
  const run=startRun(db,root,task.taskId,'memory')
  const prompt=()=>buildModelContext(db,root,run.runId)
  const first=prompt()
  assert.match(first,/记录准确率/)
  assert.match(first,/resnet 版本 A/)
  assert.doesNotMatch(first,/海报背景|训练机密/)
  assert.equal(first.match(/仅用中文/g)?.length,1)
  for(let i=0;i<12;i++) saveMemory(db,root,prior.taskId,'训练样例 '+i)
  assert.equal(prompt().match(/来源 Task/g)?.length,8)
  saveMemory(db,root,task.taskId,'大'.repeat(1500))
  saveMemory(db,root,task.taskId,'长'.repeat(1200))
  const bounded=prompt()
  assert.match(bounded,/仅用中文/)
  assert.doesNotMatch(bounded,/大大/)
  assert.ok(Buffer.byteLength(bounded.split('工作区记忆：')[1] ?? '')<=4096)
  assert.equal(listMemories(db,root).length,19)
})

await test('16.14 API recall matches whole identifiers in content and source goals',t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-identifier-'))
  const db=openDatabase(root)
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true})})
  const current=createTask(db,root,'current','API')
  const source=createTask(db,root,'source','偏好')
  const related=createTask(db,root,'related','配置Api接口')
  const unrelated=createTask(db,root,'unrelated','Rapid transit')
  saveMemory(db,root,source.taskId,'API v2')
  saveMemory(db,root,related.taskId,'接口说明')
  saveMemory(db,root,unrelated.taskId,'线路图')
  for(let i=0;i<8;i++) saveMemory(db,root,source.taskId,'rapid transit '+i)
  const lines=memoryLines(db,root,current.taskId,'api')
  assert.deepEqual(lines.map(line=>line.split('：').at(-1)),['接口说明','API v2'])
})
