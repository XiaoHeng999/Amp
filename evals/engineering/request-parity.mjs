// Offline comparison of model-visible engineering messages across two built Hosts.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createAssistantMessageEventStream,getCurrentTools} from '../../host/node_modules/@earendil-works/pi-ai/dist/index.js'

const [base,candidate,out,mode]=process.argv.slice(2)
if(!out || (mode && mode!=='--cost')) throw Error('Usage: request-parity.mjs BASE_ROOT CANDIDATE_ROOT NEW_OUTPUT [--cost]')
process.env.DEEPSEEK_API_KEY='offline'
process.env.AMP_TASK_MAX_TOKENS='2048'
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8')
const goal=read('live.mjs').match(/^const goal='(.+)'$/m)[1]
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex')
const rows=[]
async function trial(root,fixture){
  const load=path=>import(pathToFileURL(resolve(root,'host/dist/src',path+'.js')))
  const {openDatabase}=await load('storage/database')
  const {createTask}=await load('tasks/task-service')
  const {startRun}=await load('tasks/resume-service')
  const {runPi}=await load('pi-runner')
  const dir=mkdtempSync(join(tmpdir(),'amp-parity-'))
  const db=openDatabase(dir)
  try {
    const files={'spec.txt':fixture.spec,...fixture.extra}
    for(const [name,body] of Object.entries(files)) writeFileSync(join(dir,name),body)
    const inputs=Object.keys(files)
    const {taskId}=createTask(db,dir,'sample',goal)
    const {runId}=startRun(db,dir,taskId,'user_start')
    const turns=[]
    let attempts=0
    const stream=(model,context)=>{
      const i=turns.length
      const tools=getCurrentTools(context.messages)
      const messages=context.messages.map(({role,content,isError,toolName,toolCallId})=>({role,content,isError,toolName,toolCallId}))
      if(mode==='--cost'){
        const prompt=context.messages[0].content
        assert.equal(typeof prompt,'string')
        const declarations=tools.map(({name,description,parameters})=>({name,description,parameters}))
        turns.push({schema:hash(tools.map(({name,parameters})=>({name,parameters}))),
          promptBytes:Buffer.byteLength(prompt),toolBytes:Buffer.byteLength(JSON.stringify(declarations))})
      } else turns.push({tools:tools.map(t=>t.name),schema:hash(tools),messages:hash(messages)})
      const name=i<inputs.length?'read_file':'propose_file'
      const args=i<inputs.length?{path:inputs[i]}:{path:'solution.py',content:'def solve(x): return '+attempts}
      const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}
      const message={role:'assistant',api:model.api,provider:model.provider,model:model.id,usage,stopReason:'toolUse',
        timestamp:1000+i,content:[{type:'toolCall',id:'call_'+i,name,arguments:args}]}
      const response=createAssistantMessageEventStream()
      response.push({type:'start',partial:{...message,content:[]}})
      response.push({type:'done',message,reason:'toolUse'})
      return response
    }
    const result=await runPi(db,dir,taskId,runId,'evaluator',
      {provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:6},stream,undefined,
      {target:'solution.py',inputs,maxAttempts:2,check:async()=>++attempts===1?{passed:false,diagnostic:'example mismatch'}:{passed:true}})
    assert.ok(result.actionId && attempts===2)
    return turns
  } finally { db.close();rmSync(dir,{recursive:true,force:true}) }
}
for(const fixture of JSON.parse(read('cases.json'))){
  const left=await trial(base,fixture)
  const right=await trial(candidate,fixture)
  if(mode==='--cost'){
    assert.deepEqual(left.map(t=>t.schema),right.map(t=>t.schema))
    const total=turns=>({turns:turns.length,promptBytes:turns.reduce((n,t)=>n+t.promptBytes,0),
      toolBytes:turns.reduce((n,t)=>n+t.toolBytes,0)})
    rows.push({id:fixture.id,base:total(left),candidate:total(right)})
  } else rows.push({id:fixture.id,base:left,candidate:right,equal:hash(left)===hash(right)})
}
writeFileSync(out,JSON.stringify(rows,null,2)+'\n',{flag:'wx'})
if(mode==='--cost') console.log(JSON.stringify(rows))
else {
  console.log(rows.map(r=>[r.id,r.equal,r.base.length]))
  assert.ok(rows.every(r=>r.equal))
}
