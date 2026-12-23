import {test} from 'node:test'
import assert from 'node:assert/strict'
import {grade,summarizeGrades} from './workflow-score.mjs'
import {validateWorkflow} from './workflow.mjs'
const task={version:'amp.workflow.v1',id:'1',sourceDigest:'1'.repeat(64),instruction:'inspect',
  steps:[{id:'a',tool:'object',needs:[],parallelReadGroup:'reads'},
    {id:'b',tool:'assets',needs:[],parallelReadGroup:'reads'},{id:'c',tool:'edit',needs:['a','b']}]}
const calls=task.steps.map(({id,tool})=>({id,tool,args:{id},observation:true,elapsedMs:2}))
const [a,b,c]=calls
const check=rows=>grade(task,{version:'amp.trace.v1',taskDigest:validateWorkflow(task),calls:rows},calls)
test('equivalent reads accepted, premature edits blocked and duplicates never pass',()=>{
  assert.equal(check([b,a,c]).status,'passed')
  assert.equal(check([c,a,b]).status,'order')
  assert.equal(check([a,b,a,c]).status,'duplicate')
  assert.equal(check([a,b,a,c]).duplicates,1)
  assert.equal(check([a,b]).completed,2)
})
test('credit requires valid dependencies and attribution retains first failure',()=>{
  const bad=check([a,{...b,args:{}},c])
  assert.equal(bad.completed,1)
  assert.equal(bad.status,'arguments')
  assert.equal(check([a,b,{...c,error:'offline'}]).status,'execution')
  assert.equal(check([{...a,tool:'edit'},b,c]).status,'tool')
  const summary=summarizeGrades([bad,check([a,b,c])])
  assert.equal(summary.completed,4)
  assert.equal(summary.argumentAccuracy,5/6)
  assert.equal(summary.medianRecordedMs,6)
})
