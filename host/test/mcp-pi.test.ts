import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { registerMcpTools,refreshMcpTools,type McpConnection } from '../src/adapters/mcp.js'
import { bindMcp,taskMcpTools } from '../src/adapters/mcp-access.js'
import { ToolCatalog } from '../src/tools/catalog.js'

async function setup(t: TestContext) {
  const workspace=mkdtempSync(join(tmpdir(),'amp-mcp-pi-'))
  const db=openDatabase(workspace)
  t.after(()=>{ db.close(); rmSync(workspace,{recursive:true,force:true}) })
  const {taskId}=createTask(db,workspace,'main','Read the status')
  const {runId}=startRun(db,workspace,taskId,'model')
  const catalog=new ToolCatalog()
  const calls:string[]=[]
  const connection:McpConnection={id:'demo',server:{
    listTools:()=>Promise.resolve([
      {name:'lookup',parameters:{key:'string' as const},write:false},
      {name:'save',parameters:{key:'string' as const},write:true},
    ]),
    callTool:(name,input)=>{ calls.push(name); return Promise.resolve({key:input.key}) },
  }}
  await registerMcpTools(catalog,[connection])
  const grants=new Map<string,'read'|'write'>([['mcp.demo.lookup','read'],['mcp.demo.save','write']])
  assert.deepEqual(taskMcpTools(db,workspace,taskId),[])
  bindMcp(db,{catalog,grants:(root,id)=>root===workspace && id===taskId?grants:new Map()})
  return {db,workspace,taskId,runId,catalog,connection,calls,grants}
}

await test('17.11b grants are scoped to task, workspace, operation and definition',async t=>{
  const {db,workspace,taskId,catalog,connection,grants}=await setup(t)
  const other=createTask(db,workspace,'other','other')
  assert.deepEqual(taskMcpTools(db,workspace,other.taskId),[])
  assert.deepEqual(taskMcpTools(db,workspace+'x',taskId),[])
  const [read,write]=taskMcpTools(db,workspace,taskId)
  assert.ok(read && write)
  assert.equal(read.name,'mcp_demo_lookup')
  assert.deepEqual(read.parameters,{type:'object',properties:{key:{type:'string'}},required:['key'],additionalProperties:false})
  grants.set(write.id,'read')
  assert.equal(write.visible(),false)
  assert.equal(taskMcpTools(db,workspace,taskId).length,1)
  await refreshMcpTools(catalog,connection)
  assert.equal(read.visible(),false)
  assert.equal(taskMcpTools(db,workspace,taskId)[0]?.visible(),true)
})
