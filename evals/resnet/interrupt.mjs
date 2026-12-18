// Fault injection on the previously reviewed CPU test job. Use a fresh workspace.
import {openDatabase} from '../../host/dist/src/storage/database.js'
import {createTask} from '../../host/dist/src/tasks/task-service.js'
import {startRun} from '../../host/dist/src/tasks/resume-service.js'
import * as coding from '../../host/dist/src/domains/coding/coding-change-sets.js'
import {resolve,join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,copyFileSync,mkdirSync,writeFileSync,statSync} from 'node:fs'
import assert from 'node:assert/strict'

const [folder,hash,python]=process.argv.slice(2)
const root=resolve(folder), db=openDatabase(root)
try {
  const proposed=readFileSync(join(root,'cpu','train.py'))
  assert.equal(createHash('sha256').update(proposed).digest('hex'),hash)
  const job=join(root,'interrupt')
  mkdirSync(job)
  copyFileSync(join(root,'cpu','mnist.npz'),join(job,'mnist.npz'))
  for(const resume of [false,true]){
    const name=resume?'recovered':'interrupted'
    const {taskId}=createTask(db,job,randomUUID(),name)
    const {runId}=startRun(db,job,taskId,'fault injection')
    const {id}=coding.createCodingChangeSet(db,job,runId,[{target:'train.py',proposed}])
    coding.approveCodingChangeSet(db,job,id,'reviewed-sha256:'+hash)
    assert.equal(coding.executeCodingChangeSet(db,job,id).status,'completed')
    const args=['-I','train.py','--epochs','10',...(resume?['--resume']:[])]
    const start=Date.now(), controller=new AbortController()
    let saved=0, ino
    const timer=setInterval(()=>{
      const current=statSync(join(job,'checkpoint.pt'),{throwIfNoEntry:false})?.ino
      if(!resume && current && current!==ino){
        ino=current
        if(++saved===8) controller.abort()
      }
    },50)
    const result=await coding.runCodingProjectTests(db,job,id,{command:python,args,timeoutMs:180000,signal:controller.signal,
      env:{PATH:'/usr/bin:/bin',HOME:job,TMPDIR:job,OMP_NUM_THREADS:'2',CUDA_VISIBLE_DEVICES:''}}).finally(()=>clearInterval(timer))
    const record={name,args,taskId,elapsedMs:Date.now()-start,...result}
    writeFileSync(join(root,name+'.json'),JSON.stringify(record,null,2))
    console.log(record)
    if(resume) {
      assert.equal(result.exitCode,0)
      assert.match(result.stdout,/Resumed from checkpoint at epoch 8/)
      assert.match(result.stdout,/"epoch": 10/)
    } else assert.deepEqual(result.failures,['CANCELLED'])
  }
} finally {db.close()}
