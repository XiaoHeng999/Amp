// Run only reviewed bytes, in new directories. Linux test harness, not a sandbox.
import {openDatabase} from '../../host/dist/src/storage/database.js'
import {getAction} from '../../host/dist/src/tools/actions.js'
import {createTask} from '../../host/dist/src/tasks/task-service.js'
import {startRun} from '../../host/dist/src/tasks/resume-service.js'
import * as coding from '../../host/dist/src/domains/coding/coding-change-sets.js'
import {resolve,join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,copyFileSync,mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const [folder,reviewedHash,python]=process.argv.slice(2)
const root=resolve(folder), ws=join(root,'project')
const {actionId}=JSON.parse(readFileSync(join(root,'generation.json'),'utf8'))
const db=openDatabase(root)
try {
  const action=getAction(db,ws,actionId)
  assert.equal(action.status,'completed')
  const proposed=readFileSync(join(ws,'train.py'))
  assert.deepEqual(action.proposed.bytes,proposed)
  assert.equal(createHash('sha256').update(proposed).digest('hex'),reviewedHash)
  for (const name of ['cold','resume','full','corrupt','missing','cpu']) {
    const job=join(root,name)
    mkdirSync(job)
    const tmp=join(job,'.tmp')
    mkdirSync(tmp)
    const cache=join(job,'mnist.npz')
    if(name==='corrupt') writeFileSync(cache,'bad')
    else if(name!=='cold') copyFileSync(join(root,'cold','mnist.npz'),cache)
    if(name==='resume') copyFileSync(join(root,'cold','checkpoint.pt'),join(job,'checkpoint.pt'))
    const {taskId}=createTask(db,job,randomUUID(),'验证 ResNet 训练 · '+name)
    const {runId}=startRun(db,job,taskId,'训练与回归')
    const {id}=coding.createCodingChangeSet(db,job,runId,[{target:'train.py',proposed}])
    coding.approveCodingChangeSet(db,job,id,'reviewed-sha256:'+reviewedHash)
    assert.equal(coding.executeCodingChangeSet(db,job,id).status,'completed')
    const args=['-I','train.py','--epochs',name==='cold'?'1':'3']
    if(['missing','resume'].includes(name)) args.push('--resume')
    const start=Date.now()
    const result=await coding.runCodingProjectTests(db,job,id,{command:python,args,timeoutMs:240000,
      env:{PATH:'/usr/bin:/bin',HOME:tmp,TMPDIR:tmp,OMP_NUM_THREADS:'2',CUDA_VISIBLE_DEVICES:name==='cpu'?'':process.env.CUDA_VISIBLE_DEVICES??'0'}})
    const record={name,args,taskId,elapsedMs:Date.now()-start,...result}
    writeFileSync(join(root,name+'.json'),JSON.stringify(record,null,2))
    console.log(name,record.elapsedMs,result.exitCode,result.stdout,result.failures)
    if(name==='corrupt') assert.ok(readFileSync(cache).equals(Buffer.from('bad')), 'Corrupt cache overwritten')
    assert.equal(result.exitCode,['corrupt','missing'].includes(name)?1:0)
    if(name==='corrupt') assert.match(result.stderr,/SHA256/)
    if(name==='missing') assert.match(result.stderr,/checkpoint\.pt.*(missing|does not exist)/)
  }
} finally {db.close()}
