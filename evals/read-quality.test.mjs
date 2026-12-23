import {test} from 'node:test'
import assert from 'node:assert/strict'
import {canonical,quality,template} from './read-quality.mjs'

test('canonical answers preserve array order and ignore object field order',()=>{
  assert.equal(canonical([{b:2,a:1}]),canonical([{a:1,b:2}]))
  assert.notEqual(canonical([1,2]),canonical([2,1]))
  assert.equal(template({instruction:' 查 Cup.００１ '}),template({instruction:'查cup.42'}))
})

test('repeated instructions and constant answers are separate diagnostics',()=>{
  const projects=['a','b'].map(id=>({id,primary:'same',origin:id,behavior:id}))
  const tasks=projects.map(({id})=>({task_id:id,domain:'pcb',family:'location',instruction:'find J1'}))
  const answers=new Map(tasks.map(t=>[t.task_id,{expected:t.task_id}]))
  const run=()=>quality({projects,tasks,answers})
  assert.deepEqual(run().duplicates.primary,[['a','b']])
  assert.equal(run().families['pcb.location'].templates,1)
  assert.deepEqual(run().constantFamilies,[])
  answers.set('a',{expected:'b'})
  assert.deepEqual(run().constantFamilies,['pcb.location'])
})
