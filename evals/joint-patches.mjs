// A trusted benchmark coordinator combines two independent model drafts.
// Never grant a single draft task permission to write either file.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {writeFileSync,readFileSync} from 'node:fs'
import {workspaceTrial} from './workspace-trial.mjs'
import {scripted} from './trial-fixtures.mjs'
import {runPi} from '../host/dist/src/pi-runner.js'
import {configuredModels} from '../host/dist/src/pi-models.js'
import {currentPatch,patchBytes} from '../host/dist/src/tools/patch-store.js'
import {createTask} from '../host/dist/src/tasks/task-service.js'
import {startRun} from '../host/dist/src/tasks/resume-service.js'
import {createCheckedPatchSet} from '../host/dist/src/domains/coding/checked-patches.js'
import {approveCodingChangeSet,executeCodingChangeSet} from '../host/dist/src/domains/coding/coding-change-sets.js'

const [mode,out]=process.argv.slice(2)
const live=mode==='--live'
if(!out||(!live && mode!=='--offline')||(live && !process.env.DEEPSEEK_API_KEY))
  throw Error('Usage: joint-patches.mjs --offline|--live NEW_FILE')
writeFileSync(out,'',{flag:'wx'})
if(!live) process.env.DEEPSEEK_API_KEY='offline'
const model={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:5}
const maxTokens=512
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
const models=configuredModels(model)
const samples=[]
async function trial({db,dir,launch},port){
  const files={'src/client.ini':'port=8080\r\ntimeout=30\r\n','src/server.ini':'workers=4\nport=8080\n'}
  const targets=Object.keys(files)
  const read=path=>readFileSync(join(dir,path),'utf8')
  const expected=path=>files[path].replace('8080',String(port))
  const count=()=>db.prepare('SELECT count(*) n FROM coding_change_sets').get().n
  const sample={port,drafts:0,requests:0,tokens:0,submitted:false,delivered:false}
  samples.push(sample)
  for(const path of targets) writeFileSync(join(dir,path),files[path])
  const goal='只把目标文件中的端口 8080 改为 '+port+'，保留其他所有字节和原始换行，生成补丁草稿。'
  const tasks=launch(targets.map(target=>({target,goal,after:0,patchDraft:true,readRoots:['src']})),[])
  const edits=[]
  for(const [i,{taskId,runId}] of tasks.entries()){
    const path=targets[i],usage=[]
    let turn=0
    const stream=(selected,context,options)=>{
      sample.requests++
      if(!live){
        if(!turn++) return scripted(selected,0,'read_file',{path})
        return scripted(selected,1,'propose_patch',{path,base_digest:createHash('sha256').update(files[path]).digest('hex'),
          old_text:'8080',new_text:String(port)})
      }
      const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
      usage.push(response.result().then(m=>m.usage.totalTokens))
      return response
    }
    const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
    sample.tokens+=(await Promise.all(usage)).reduce((a,b)=>a+b,0)
    const owner={db,workspace:dir,taskId}
    const draft=currentPatch(owner)
    if(!draft || draft.path!==path || draft.candidateId!==result.candidate?.candidateId) continue
    const {original,proposed}=patchBytes(owner,draft.candidateId)
    edits.push({target:path,baseDigest:draft.baseDigest,oldText:original.toString(),newText:proposed.toString()})
    sample.drafts++
  }
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get().n,0)
  assert.ok(targets.every(t=>read(t)===files[t]))
  if(edits.length!==targets.length) return
  const {taskId}=createTask(db,dir,'joint',goal)
  const {runId}=startRun(db,dir,taskId,'model')
  const policy={targets,check:texts=>targets.every(t=>texts.get(t)===expected(t))}
  if(!live){
    const bad=edits.map((edit,i)=>i?{...edit,newText:'port=9999'}:edit)
    await assert.rejects(createCheckedPatchSet(db,dir,runId,policy,bad),/JOINT_CHECK_FAILED/)
    assert.equal(count(),0)
    sample.inconsistentRejected=true
  }
  let set
  try {set=await createCheckedPatchSet(db,dir,runId,policy,edits)}
  catch(error){
    if(error.message!=='JOINT_CHECK_FAILED') throw error
    assert.equal(count(),0)
    return
  }
  assert.equal(count(),1)
  assert.ok(targets.every(t=>read(t)===files[t]))
  assert.equal(set.status,'proposed')
  sample.submitted=true
  approveCodingChangeSet(db,dir,set.id,'owner')
  const result=executeCodingChangeSet(db,dir,set.id)
  sample.delivered=result.status==='completed' && targets.every(t=>read(t)===expected(t))
}
for(const port of [8181,8282,8383]){
  await workspaceTrial(ctx=>trial(ctx,port))
  const sample=samples.at(-1)
  console.log(sample)
  writeFileSync(out,JSON.stringify({mode,model,maxTokens,samples},null,2)+'\n')
  if(!live) assert.ok(sample.delivered)
}
