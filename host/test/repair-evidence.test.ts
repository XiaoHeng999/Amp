import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {repairEvidence} from '../src/tasks/repair-evidence.js'
import {proposalCheck} from '../src/tasks/proposal-check.js'
import {openDatabase} from '../src/storage/database.js'
import {createTask,getEvents} from '../src/tasks/task-service.js'
import {startRun} from '../src/tasks/resume-service.js'

const publicTests=[[[1],1],[[2],2],[[3],3]] as const
await test('same score can hide regression, then successful repair before approval',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'repair-'))
  const db=openDatabase(dir)
  try {
    const {taskId}=createTask(db,dir,'repair','repair')
    const {runId}=startRun(db,dir,taskId,'model')
    const gate=proposalCheck(db,taskId,runId,{target:'out',inputs:[],maxAttempts:3,
      check:source=>Promise.resolve(source==='ok'?{passed:true,publicTests,outcomes:[true,true,true]}:
        {passed:false,diagnostic:'mismatch',publicTests,outcomes:[source==='one',source==='two',false]})})
    await assert.rejects(gate.validate('out','one'),/Preserve passing cases.*\[\[1\],1\]/)
    await assert.rejects(gate.validate('out','two'),/Fixed 1, newly broken 1.*Restore.*\[\[1\],1\]/)
    await gate.validate('out','ok')
    const events=getEvents(db,dir,taskId,0)?.filter(e=>e.kind==='check.evidence')
    assert.deepEqual(events?.map(e=>JSON.parse(e.text) as unknown),[
      {attempt:1,comparedTo:null,total:3,matched:1,fixed:0,broken:0},
      {attempt:2,comparedTo:1,total:3,matched:1,fixed:1,broken:1},
      {attempt:3,comparedTo:2,total:3,matched:3,fixed:2,broken:0},
    ])
    assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
    await assert.rejects(gate.validate('out','again'),/ALREADY_CHECKED/)
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
await test('missing measurements do not erase snapshots or permit unsupported success',()=>{
  const observe=repairEvidence()
  const outcomes=[false,true,true]
  observe({passed:false,outcomes,publicTests},1)
  outcomes.fill(true)
  assert.equal(observe({passed:false},2),undefined)
  assert.throws(()=>observe({passed:true},3))
  assert.throws(()=>observe({passed:true,outcomes,publicTests:[...publicTests].reverse()},3))
  assert.equal(observe({passed:true,outcomes,publicTests},3)?.summary.fixed,1)
})
await test('inconsistent results fail closed and oversized controls are omitted',()=>{
  const observe=repairEvidence()
  for (const outcomes of [[true], [true,true,true],Array<boolean>(3)]) {
    assert.throws(()=>observe({passed:false,outcomes,publicTests},1))
  }
  const result=observe({passed:false,outcomes:[true,false],publicTests:[['x'.repeat(400),1],[2,3]]},1)
  assert.doesNotMatch(result?.hint??'',/xxxxx/)
})

await test('a unique ordering hypothesis only informs retries and cannot override rejection',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'order-'))
  const db=openDatabase(dir)
  try {
    const {taskId}=createTask(db,dir,'ordered','ordered')
    const {runId}=startRun(db,dir,taskId,'model')
    const tests=[
      [[['p',1],['q',2]],['p','q']],
      [[['p',1],['q',2],['p',3]],['p','q']],
      [[['p',3],['q',2],['p',1]],['q','p']],
      [[['p',1],['q',1]],['p','q']],
      [[['p',1],['q',1],['p',1]],['p','q']],
    ] as const
    const gate=proposalCheck(db,taskId,runId,{target:'out',inputs:[],maxAttempts:2,
      check:()=>Promise.resolve({passed:false,diagnostic:'mismatch',publicTests:tests,outcomes:tests.map(()=>false)})})
    await assert.rejects(gate.validate('out','one'),/first value ascending, then by first occurrence index ascending/)
    await assert.rejects(gate.validate('out','two'),/CHECK_ATTEMPTS_EXHAUSTED/)
    assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
