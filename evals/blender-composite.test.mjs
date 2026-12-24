import {collectBlender} from './blender-controls.mjs'
import {readBatch} from './model-pairs.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {benchmark} from './agent-session.mjs'
import {playNative} from './interactive-benchmark.mjs'
import {save} from './recovery-suite.mjs'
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

test('one progressive session keeps placement private and invalidates its approval',
  {skip:!process.env.AMP_BLENDER_BIN},async t=>{
    const root=mkdtempSync(join(tmpdir(),'amp-single-'))
    t.after(()=>rmSync(root,{recursive:true,force:true}))
    const row=await composite(join(root,'42-direct'),42,false)
    save(join(root,'summary.json'),[row,{...row,recover:true}])
    const suite=benchmark(root,'composite')
    assert.equal(suite.tasks().length,1)
    const env=suite.create('composite-42')
    t.after(()=>env.close())
    let staged=false
    await playNative({initial:env.initial,async step(request) {
      const r=await env.step(request)
      if (r.nextStage==='material') {
        staged=true
        assert.equal(env.artifact(),null)
        assert.equal(env.evaluate().verified,false)
        await env.step({op:'describe',name:'publish_candidate'})
        const early=await env.step({op:'call',name:'publish_candidate',args:{revision:1}})
        assert.equal(early.code,'CANDIDATE_REQUIRED')
      }
      return r
    }},true)
    assert.ok(staged)
    assert.equal(env.evaluate().revision,3)
    assert.equal(env.evaluate().status,'passed')
    assert.ok(env.artifact()['source.blend'].length>0)
  })

test('geometry rejection blocks delivery before spatial and material recovery',
  {skip:!process.env.AMP_BLENDER_BIN},async t=>{
    const root=mkdtempSync(join(tmpdir(),'amp-composite-control-'))
    t.after(()=>rmSync(root,{recursive:true,force:true}))
    const row=await composite(join(root,'43-direct'),43,false)
    save(join(root,'summary.json'),[row])
    const out=join(root,'controls')
    await collectBlender(root,out)
    const [{trials,failedTurn}]=readBatch(out,'controls','amp.native.control.v1')
    const [direct,blocked,recovered]=trials
    assert.deepEqual(blocked.history.slice(0,-1),recovered.history.slice(0,failedTurn))
    assert.equal(blocked.stop,'VERIFICATION_REQUIRED')
    assert.equal(blocked.score.published,false)
    assert.deepEqual(recovered.history.filter(h=>!h.response.ok).map(h=>h.response.code),
      ['GEOMETRY_MISMATCH','MATERIAL_MISMATCH'])
    assert.equal(recovered.score.revision,4)
    assert.deepEqual(recovered.files,direct.files)
  })
