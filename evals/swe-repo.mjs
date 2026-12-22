// Public issues and clean repository copies only. No target hints or test results.
import assert from 'node:assert/strict'
import {cpSync,readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {workspaceTrial} from './workspace-trial.mjs'
import {runPi} from '../host/dist/src/pi-runner.js'
import {configuredModels} from '../host/dist/src/pi-models.js'
import {getAction} from '../host/dist/src/tools/actions.js'
import {getEvents} from '../host/dist/src/tasks/task-service.js'

const [mode,root,out]=process.argv.slice(2)
if(mode!=='--live'||!out||!process.env.DEEPSEEK_API_KEY) throw Error('Usage: swe-repo.mjs --live DATA NEW_DIR')
const model={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:12}
const models=configuredModels(model)
const maxTokens=2048
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
const goal='读取 issue.txt，自己在 repo 目录定位实现并修复。只修改已有 Python 实现文件，禁止修改测试。先搜索文件名或在相关子目录搜索文本，大文件按行读取。读到证据后用 propose_file 提交 edits.json。内容为 JSON 数组，每项 {"path":"repo/实际路径.py","old_text":"唯一的连续原文","new_text":"替换文本"}，保留精确缩进和换行，每个文件一次替换，最多四个文件。提交前检查路径及原文。'
const target='edits.json'
const rows=[]
const hash=data=>createHash('sha256').update(data).digest('hex')
mkdirSync(out)
for(const key of JSON.parse(readFileSync(join(root,'ids.json')))){
  assert.match(key,/^[a-z]+__[a-z]+-\d+$/)
  await workspaceTrial(async({dir,db,launch})=>{
    const issue=readFileSync(join(root,key,'issue.txt'))
    cpSync(join(root,key,'clean'),join(dir,'repo'),{recursive:true})
    writeFileSync(join(dir,'issue.txt'),issue)
    const [{taskId,runId}]=launch([{goal,target,after:0,readRoots:['repo']}],['issue.txt'])
    const trace=[],usage=[],seen=new Set(),reads=new Set(),hits=new Set(),errors=[]
    const stream=(selected,context,options)=>{
      for(const m of context.messages){
        if(m.role!=='toolResult'||seen.has(m.toolCallId)) continue
        seen.add(m.toolCallId)
        if(m.isError){errors.push(m.toolName);continue}
        if(!['read_file','search_text'].includes(m.toolName)) continue
        const data=JSON.parse(m.content.map(c=>c.text??'').join(''))
        if(typeof data.text==='string') reads.add(data.path)
        for(const hit of data.items??[]) hits.add(hit.path)
      }
      const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
      usage.push(response.result().then(m=>{
        trace.push({turn:trace.length+1,stop:m.stopReason,tokens:m.usage.totalTokens,
          calls:m.content.filter(v=>v.type==='toolCall').map(v=>({
            name:v.name,hash:hash(JSON.stringify(v.arguments??{},Object.keys(v.arguments??{}).sort()))
          }))})
        return m.usage.totalTokens
      }))
      return response
    }
    const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
    const action=result.actionId && getAction(db,dir,result.actionId)
    assert.ok(!existsSync(join(dir,target)))
    assert.deepEqual(readFileSync(join(dir,'issue.txt')),issue)
    const count=db.prepare('SELECT count(*) n FROM actions').get().n
    assert.ok(count===0 || (count===1 && action?.target===target && action.status==='pending'))
    const calls=getEvents(db,dir,taskId,0).filter(e=>e.kind==='tool.dispatched').map(e=>JSON.parse(e.text).tool)
    const row={key,issueHash:hash(issue),status:result.reason??result.status,calls,reads:[...reads],hits:[...hits],errors,
      trace,requests:usage.length,tokens:(await Promise.all(usage)).reduce((a,b)=>a+b,0)}
    if(action){
      row.hash=hash(action.proposed.bytes)
      writeFileSync(join(out,key+'.json'),action.proposed.bytes,{flag:'wx'})
    }
    rows.push(row)
    console.log(key,row.status,Boolean(row.hash),row.requests,row.tokens)
    writeFileSync(join(out,'report.json'),JSON.stringify({model,maxTokens,goal,rows},null,2)+'\n')
  })
}
