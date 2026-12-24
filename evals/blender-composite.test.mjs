import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {composite} from './blender-composite.mjs'
import {verify} from './blender-workflow.mjs'

test('correct color alone cannot pass a combined task',()=>{
  const before={matches:['杯子'],missing:[],anchor:[0,0],world:[0,0,0],protected:['Blue'],
    materials:[{users:['杯子','保护对象']}]}
  const edit={object:'杯子',slot:0,rgb:[1,0,0],anchorOffset:[0.1,0]}
  const after={...before,materials:[{users:['杯子'],rgb:[1,0,0]}],table:[0.1,0,0]}
  verify(edit,before,after)
  assert.throws(()=>verify(edit,before,{...after,table:[0.2,0,0]}))
  assert.throws(()=>verify(edit,before,{...after,protected:['Red']}))
})
test('failed color verification recovers without publishing intermediate placement',
  {skip:!process.env.AMP_BLENDER_BIN},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'amp-composite-test-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const out=join(dir,'run')
    const row=await composite(out,44,true)
    assert.deepEqual(row.failures,['MATERIAL_MISMATCH'])
    const ep=JSON.parse(readFileSync(join(out,'episode.json')))
    assert.equal(ep.placement.score.status,'passed')
    assert.equal(ep.material.score.revision,2)
    assert.ok(existsSync(join(out,'candidate/source.blend')))
    assert.ok(!existsSync(join(out,'placement')))
  })
