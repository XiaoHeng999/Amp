import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openDatabase} from '../../../../host/dist/src/storage/database.js'
import {createTask} from '../../../../host/dist/src/tasks/task-service.js'
import {memoryLines,saveMemory} from '../../../../host/dist/src/tasks/memory.js'
import {startRun,waitForQuestion,replyToQuestion} from '../../../../host/dist/src/tasks/resume-service.js'
import {piQuestionTool} from '../../../../host/dist/src/pi-tools.js'
const dir=mkdtempSync(join(tmpdir(),'amp-boundary-'))
const db=openDatabase(dir)
try{
 const task=(id,goal)=>createTask(db,dir,id,goal).taskId
 const src=task('preferences','记录偏好'), dest=task('target','API')
 const memory=content=>saveMemory(db,dir,src,content)
 const recall=()=>memoryLines(db,dir,dest,'API').map(s=>s.split('：').at(-1))
 memory('API v2')
 const clean=recall()
 for(let i=0;i<8;i++)memory('rapid transit '+i)
 const noisy=recall()
 const questions=[]
 for(const question of ['标题是什么？','确认删除旧版本吗？','是否可以移除旧版本？','是否可以清空草稿？']){
  const id='q'+questions.length
  const run=startRun(db,dir,task(id,'起草说明'),'model')
  const {questionId}=waitForQuestion(db,dir,run.runId,question)
  const {runId}=replyToQuestion(db,dir,'answer-'+id,questionId,'是')
  const result=await piQuestionTool(db,dir,runId).execute(id,{question})
  questions.push({question,reused:!!result.details?.reused})
 }
 console.log(JSON.stringify({clean,noisy,questions,actions:db.prepare('select count(*) n from actions').get().n},null,2))
}finally{db.close();rmSync(dir,{recursive:true,force:true})}
