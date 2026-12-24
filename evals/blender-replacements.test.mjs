import {test} from 'node:test'
import assert from 'node:assert/strict'
import {design,balancedFactory} from './blender-replacements.mjs'

test('replacement allocation is deterministic and keeps development and test counts',()=>{
  const items=new Map(Array.from({length:8},(_,i)=>['b'+i,{domain:'blender',split:i<3?'dev':'test'}]))
  const keys=[...items.keys()]
  const cases=design(items,keys)
  assert.deepEqual(cases,design(items,keys.reverse()))
  assert.equal(new Set(cases.map(s=>JSON.stringify(s.layout))).size,8)
  const original=()=>({tasks:()=>keys.filter(k=>items.get(k).split==='dev').map(id=>({id,domain:'blender'}))})
  const entries=cases.map(s=>({source:{split:s.split},entry:{id:s.id,domain:'blender'},provenance:{replaces:s.replaces}}))
  const suite=balancedFactory(original,'.',entries)('.','dev')
  assert.equal(suite.tasks().length,3)
  assert.throws(()=>suite.create('b1'),/QUARANTINED/)
  assert.throws(()=>design(items,['b1','b1']),/INVALID_REPLACEMENT/)
  assert.throws(()=>design(items,['unknown']),/UNSUPPORTED_REPLACEMENT/)
})
