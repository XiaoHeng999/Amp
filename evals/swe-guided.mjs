// Billable, guided subset. Only public issues and original excerpts go to the model.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {workspaceTrial} from './workspace-trial.mjs'
import {configuredModels} from '../host/dist/src/pi-models.js'
import {runPi} from '../host/dist/src/pi-runner.js'
import {patchBytes,currentPatch} from '../host/dist/src/tools/patch-store.js'
import {getEvents} from '../host/dist/src/tasks/task-service.js'

const [mode,cache,out]=process.argv.slice(2)
if(mode!=='--live'||!out||!process.env.DEEPSEEK_API_KEY) throw Error('Usage: swe-guided.mjs --live CACHE NEW_DIR')
const fixture=JSON.parse(readFileSync(join(cache,'cases.json')))
const model={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:6}
const models=configuredModels(model)
const maxTokens=2048
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
const target='src/fragment.py'
const issue='issue.txt'
const goal='读取 issue.txt 和目标文件。目标是原始 Python 源码片段，保留原缩进。针对 issue 做一次最小、精确的局部替换，保持其他行为，提交补丁草稿。'
const rows=[]
const hash=data=>createHash('sha256').update(data).digest('hex')
mkdirSync(out)
for(const {key,entry,snippet} of fixture){
  assert.match(key,/^[a-z]+__[a-z]+-[0-9]+$/)
  const record=JSON.parse(readFileSync(join(cache,key,'record.json')))
  const original=readFileSync(join(cache,key,'original'),'utf8')
  assert.equal(original.split(snippet).length,2)
  const description=record.issue+'\n\n'+entry
  await workspaceTrial(async({db,dir,launch})=>{
    writeFileSync(join(dir,target),snippet)
    writeFileSync(join(dir,issue),description)
    const [{taskId,runId}]=launch([{target,goal,after:0,readRoots:['src'],patchDraft:true}],[issue])
    const usage=[]
    const stream=(selected,context,options)=>{
      const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
      usage.push(response.result().then(m=>m.usage.totalTokens))
      return response
    }
    const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
    const owner={db,workspace:dir,taskId}
    const draft=currentPatch(owner)
    const events=getEvents(db,dir,taskId,0)
    const reads=[target,issue].every(path=>events.some(e=>e.kind==='tool.read' && e.text.endsWith(' 读取 '+path)))
    assert.equal(readFileSync(join(dir,target),'utf8'),snippet)
    assert.equal(readFileSync(join(dir,issue),'utf8'),description)
    assert.equal(db.prepare('SELECT count(*) n FROM actions').get().n,0)
    const row={key,commit:record.commit,entry,inputHash:hash(JSON.stringify([description,snippet])),reads,status:result.reason??result.status,
      requests:usage.length,tokens:(await Promise.all(usage)).reduce((a,b)=>a+b,0)}
    if(reads && draft && draft.candidateId===result.candidate?.candidateId && draft.path===target){
      const proposed=patchBytes(owner,draft.candidateId).proposed.toString()
      const file=original.replace(snippet,()=>proposed)
      row.hash=hash(file)
      writeFileSync(join(out,key+'.py'),file,{flag:'wx'})
    }
    rows.push(row)
    console.log(key,row.status,reads,Boolean(row.hash),row.tokens)
    writeFileSync(join(out,'report.json'),JSON.stringify({model,maxTokens,goal,rows},null,2)+'\n')
  })
}
