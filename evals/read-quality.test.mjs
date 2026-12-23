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

import {partition} from './read-split.mjs'
const project=(id,domain='pcb')=>({id,domain,primary:id,source_digest:id,origin:id,behavior:id})

test('partition preserves domains and is independent of input order',()=>{
  const input=Array.from({length:12},(_,i)=>project(String(i),i<8?'pcb':'blender'))
  const result=partition(input)
  assert.deepEqual(partition(input.toReversed()),result)
  assert.equal(result.test.filter(p=>p.domain==='pcb').length,2)
  assert.equal(result.test.length,3)
  assert.equal(new Set([...result.test,...result.dev]).size,12)
  assert.throws(()=>partition(input,42,1),/INVALID_SPLIT/)
})

test('transitive aliases stay together or fail closed',()=>{
  const linked=[project('a'),{...project('b'),primary:'a'},{...project('c'),origin:'b'}]
  assert.throws(()=>partition(linked),/UNSPLITTABLE/)
  const {dev,test:held}=partition([...linked,project('d')])
  assert.ok([dev,held].some(group=>linked.every(p=>group.includes(p))))
})
