import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun, recoverInterruptedRuns } from '../src/tasks/resume-service.js'
import { approveCodingChangeSet, createCodingChangeSet, executeCodingChangeSet, getCodingChangeSet, listCodingTestReports, runCodingProjectTests } from '../src/domains/coding/coding-change-sets.js'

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

await test('08.06 project test saves exit code and failure item for its change set', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-coding-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'a.txt'), 'old')
    const { taskId } = createTask(db, dir, 'coding-test', 'run tests')
    const run = startRun(db, dir, taskId, 'fixture')
    const set = createCodingChangeSet(db, dir, run.runId, [{ target: 'a.txt', proposed: Buffer.from('new') }])
    approveCodingChangeSet(db, dir, set.id, 'alice')
    executeCodingChangeSet(db, dir, set.id)
    const result = await runCodingProjectTests(db, dir, set.id, { command: process.execPath, args: ['-e', "console.error('FAIL sample'); process.exit(1)"] })
    assert.equal(result.exitCode, 1)
    assert.deepEqual(result.failures, ['FAIL sample'])
    assert.equal(result.changeSetId, set.id)
    const report = listCodingTestReports(db, dir, taskId)[0]
    assert.equal(report?.id, result.id)
    assert.equal(report?.changeSetId, set.id)
    assert.match(report?.diff ?? '', /\+new/)
    assert.equal(db.prepare('SELECT checkpoint FROM steps WHERE task_id = ?').get(taskId)?.checkpoint, 'test_needs_fix')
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

import {runProcess} from '../src/domains/process.js'
import {existsSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'

await test('15.E05 bounded output, timeout and cancellation of a real child tree',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-process-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const run=(script:string,timeout:number,signal?:AbortSignal)=>runProcess(process.execPath,['-e',script],{cwd:dir,timeout,signal})
  assert.equal((await run('setInterval(()=>{},1000)',50)).error?.message,'TIMEOUT')
  const flood=await run("process.stdout.write('a'.repeat(2000000))",3000)
  assert.equal(flood.error?.message,'OUTPUT_LIMIT')
  assert.equal(flood.stdout.length,1048576)
  const controller=new AbortController()
  const child="require('fs').writeFileSync('ready',''); setTimeout(()=>require('fs').writeFileSync('late',''),350)"
  const running=run(`require('child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}]);setInterval(()=>{},1000)`,5000,controller.signal)
  for(let i=0;i<150&&!existsSync(join(dir,'ready'));i++) await delay(20)
  assert.ok(existsSync(join(dir,'ready')))
  controller.abort()
  assert.equal((await running).error?.message,'CANCELLED')
  await delay(450)
  assert.equal(existsSync(join(dir,'late')),false)
})

await test('project timeout is bounded and interrupted tests are never replayed as questions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-timeout-'))
  const db = openDatabase(dir)
  try {
    const {taskId}=createTask(db,dir,'timeout','train')
    const {runId}=startRun(db,dir,taskId,'fixture')
    const set=createCodingChangeSet(db,dir,runId,[{target:'train.py',proposed:Buffer.from('test')}])
    approveCodingChangeSet(db,dir,set.id,'owner')
    executeCodingChangeSet(db,dir,set.id)
    const command={command:process.execPath,args:['-e','setTimeout(()=>{},5000)']}
    await assert.rejects(runCodingProjectTests(db,dir,set.id,{...command,timeoutMs:600001}),/INVALID_TEST_TIMEOUT/)
    const report=await runCodingProjectTests(db,dir,set.id,{...command,timeoutMs:300})
    assert.equal(report.exitCode,null)
    assert.deepEqual(report.failures,['TIMEOUT'])
    const second=createTask(db,dir,'interrupted','other test')
    startRun(db,dir,second.taskId,'fixture')
    db.prepare("UPDATE steps SET checkpoint='testing' WHERE task_id=?").run(second.taskId)
    recoverInterruptedRuns(db)
    assert.equal(db.prepare('SELECT status FROM tasks WHERE id=?').get(second.taskId)?.status,'failed')
    assert.equal(db.prepare('SELECT id FROM questions').get(),undefined)
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
