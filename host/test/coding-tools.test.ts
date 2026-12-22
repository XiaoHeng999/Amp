import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { createCodingChangeSet } from '../src/domains/coding/coding-change-sets.js'
import { latestReportSummary } from '../src/domains/coding/report-summary.js'

function setup(t: TestContext) {
  const workspace = mkdtempSync(join(tmpdir(),'amp-coding-tool-'))
  const db = openDatabase(workspace)
  t.after(()=>{ db.close(); rmSync(workspace,{recursive:true,force:true}) })
  function task(key: string) {
    const {taskId} = createTask(db,workspace,key,'Summarize tests')
    const {runId} = startRun(db,workspace,taskId,'model')
    const set = createCodingChangeSet(db,workspace,runId,[{target:'src.txt',proposed:Buffer.from('private diff')}])
    function add(id:string, failures:string[], code:number|null=1, date='2026-12-22') {
      db.prepare(`INSERT INTO coding_test_runs VALUES (?,?,'private command','[]',?,'private out','private err',?,?)`)
        .run(id,set.id,code,JSON.stringify(failures),date)
    }
    return {taskId,runId,add,summary:()=>latestReportSummary(db,workspace,taskId)}
  }
  return {db,workspace,task}
}

await test('17.10a latest report uses task ownership and row order on timestamp ties', t=>{
  const {db,workspace,task}=setup(t)
  const a=task('a')
  task('b').add('other',['FAIL private'],1,'2027')
  assert.deepEqual(a.summary(),{report:null})
  a.add('first',['FAIL old'])
  a.add('second',['FAIL new'],null)
  a.add('older',['FAIL older'],1,'2025')
  assert.deepEqual(a.summary(),{report:{exitCode:null,failureCount:1,failures:['FAIL new'],truncated:false}})
  assert.throws(()=>latestReportSummary(db,workspace+'-other',a.taskId),/TASK_NOT_FOUND/)
  a.add('success',[],0)
  assert.deepEqual(a.summary(),{report:{exitCode:0,failureCount:0,failures:[],truncated:false}})
  db.prepare("UPDATE coding_test_runs SET failures_json='bad' WHERE id='success'").run()
  assert.throws(a.summary,/INVALID_TEST_REPORT/)
})

await test('17.10a bound items, UTF-8 and escaped JSON without leaking raw logs', t=>{
  const a=setup(t).task('long')
  for (const [i,line] of ['FAIL test','🌳'.repeat(301),'\u0001'.repeat(300)].entries()) {
    a.add(String(i),Array<string>(15).fill(line))
    const result=a.summary()
    const json=JSON.stringify(result)
    assert.ok(Buffer.byteLength(json)<=4096)
    assert.doesNotMatch(json,/private|�/)
    assert.equal(result.report?.failureCount,15)
    assert.equal(result.report?.truncated,true)
    assert.equal(result.report?.failures[0],Array.from(line).slice(0,300).join(''))
    assert.ok(result.report && result.report.failures.length<=10)
  }
})

import { reportTool } from '../src/tools/selection.js'
import { codingTools } from '../src/domains/coding/coding-tools.js'
import { defaultRunPermissions } from '../src/tools/dispatcher.js'
import { DomainCatalog, enableTaskPackages, executeTaskTool, listTaskTools } from '../src/domains/domain-packages.js'
import { ToolCatalog } from '../src/tools/catalog.js'

await test('17.10b task package rejects overrides, other tasks, missing environment and revoked grants', async t=>{
  const {db,workspace,task}=setup(t)
  const a=task('a'), b=task('b')
  const permissions = new Set(defaultRunPermissions())
  const coding=codingTools(db,workspace,a.taskId,()=>permissions)
  const remote=codingTools(db,workspace,a.taskId,()=>permissions,'remote')
  assert.equal(coding.visible(),false)
  await assert.rejects(coding.read({}),/TASK_TOOL_FORBIDDEN/)
  assert.throws(()=>remote.enable(),/DOMAIN_NOT_AUTHORIZED/)
  coding.enable()
  assert.equal(coding.visible(),true)
  assert.equal(codingTools(db,workspace,b.taskId,()=>permissions).visible(),false)
  assert.equal(remote.visible(),false)
  await assert.rejects(remote.read({}),/TASK_TOOL_FORBIDDEN/)
  await assert.rejects(coding.read({taskId:b.taskId}),/INVALID_TOOL_ARGUMENT/)
  assert.deepEqual(await coding.read({}),{report:null})
  const pending=coding.read({})
  permissions.delete(reportTool.permission)
  await assert.rejects(pending,/TASK_TOOL_FORBIDDEN/)
  assert.equal(coding.visible(),false)
  await assert.rejects(coding.read({}),/TASK_TOOL_FORBIDDEN/)
  permissions.add(reportTool.permission)
  db.prepare("DELETE FROM task_domains WHERE task_id=?").run(a.taskId)
  await assert.rejects(coding.read({}),/TASK_TOOL_FORBIDDEN/)
})

await test('17.10b a missing dependency after enablement prevents listing and execution', async t=>{
  const {db,workspace,task}=setup(t)
  const {taskId}=task('a')
  const tools=new ToolCatalog()
  let calls=0
  tools.register({id:'demo.read',parameters:{},execute:()=>Promise.resolve(++calls)})
  const domains=new DomainCatalog(tools)
  domains.register({name:'demo',tools:['demo.read'],requires:['demo'],previewers:[],validators:[],skills:[]})
  let available=true
  t.mock.method(domains,'inspectEnvironment',()=>({available,missing:available?[]:['demo']}))
  enableTaskPackages(db,domains,tools,workspace,taskId,['demo'],defaultRunPermissions,'local')
  available=false
  assert.deepEqual(listTaskTools(db,domains,tools,workspace,taskId,defaultRunPermissions,'local'),[])
  await assert.rejects(executeTaskTool(db,domains,tools,workspace,taskId,'demo.read',{},defaultRunPermissions,'local'),/TASK_TOOL_FORBIDDEN/)
  assert.equal(calls,0)
})
