import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {relation,parentRelation,solve,runRelation} from './blender-relations.mjs'
import {verify} from './blender-workflow.mjs'

test('relative placement requires unchanged anchor and contact',()=>{
  const {goal}=relation(42)
  const before={matches:['杯子'],missing:[],anchor:[-0.12,0.04],parent:'父级',materials:[]}
  const edit={object:'杯子',steps:[{op:'place'}],anchorOffset:goal.offset}
  const table=solve(goal,before)
  assert.ok(Math.abs(table[0]-0.06)<1e-6)
  verify(edit,before,{...before,table})
  assert.throws(()=>verify(edit,before,{...before,table,anchor:[0,0]}))
  assert.throws(()=>verify(edit,before,{...before,table:[...table.slice(0,2),0.01]}))
})
test('native rotated tabletop placement',{skip:!process.env.AMP_BLENDER_BIN},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-relations-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const result=await runRelation(join(dir,'scene'),relation(44))
  assert.equal(result.status,'passed')
})

test('parent transform uses rotation and translation and rejects local coordinate drift',()=>{
  const parentMatrix=[[0,-1,0,2],[1,0,0,3],[0,0,1,4],[0,0,0,1]]
  const before={world:[1,2,3],parentMatrix,parent:'父级',matches:['杯子'],missing:[],materials:[]}
  assert.deepEqual(solve({target:[1,2,3]},before),[-1,2,4])
  const edit={object:'杯子',steps:[{op:'move'}],parentTarget:[1,2,3],expectedWorld:[0,4,7]}
  const after={...before,world:edit.expectedWorld,local:edit.parentTarget}
  verify(edit,before,after)
  assert.throws(()=>verify(edit,before,{...after,local:[0,4,7]}))
  assert.throws(()=>verify(edit,before,{...after,parentMatrix:[]}))
})
test('native parent-space target',{skip:!process.env.AMP_BLENDER_BIN},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-parent-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  assert.equal((await runRelation(join(dir,'scene'),parentRelation(43))).status,'passed')
})
