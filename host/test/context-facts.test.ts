import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compactWorkFacts, type workFacts } from '../src/conversations/work.js'

await test('16.08 grouped steps round-trip without merging approvals, sources, replies or deliveries',()=>{
  const step=(n:number)=>({messages:[1],step:n,status:'ready',approval:null,delivered:null})
  const delivered={path:'a.md',version:1,digest:'abc'}
  const facts:ReturnType<typeof workFacts>=[
    step(1),step(2),step(3),
    {...step(4),approval:'pending'},
    {...step(5),status:'running'},
    {...step(6),delivered},{...step(7),delivered},
    {...step(8),messages:[1,4]},
    {...step(1),messages:[5]},
    {...step(2),messages:[6]},
    ...[1,2,3].map(n=>({...step(n),messages:[7]})),
  ]
  const packed=compactWorkFacts(facts)
  assert.deepEqual(packed.slice(0,8),facts.slice(0,8))
  assert.equal(packed.length,facts.length-2)
  assert.ok(JSON.stringify(packed).length<JSON.stringify(facts).length)
  const restored=packed.flatMap(item=>{
    if ('step' in item) return [item]
    const {steps,...shared}=item
    return steps.map(step=>({...shared,step}))
  })
  assert.deepEqual(restored,facts)
})
