import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {composite} from './blender-composite.mjs'
import {save} from './recovery-suite.mjs'
import {blenderCase} from './blender-gap.mjs'
import {compositeSuite} from './blender-composite-session.mjs'

test('validate color and evidence before opening Blender',()=>{
  assert.throws(()=>compositeSuite('',[2,0,0]),/INVALID_COLOR/)
  assert.throws(()=>blenderCase({version:'amp.gaps.v1',patterns:[]},'',42),/MISSING_GAP/)
})

test('failed placement and material attempts preserve stage boundaries',
  {skip:!process.env.AMP_BLENDER_BIN},async t=>{
    const root=mkdtempSync(join(tmpdir(),'amp-scene-gap-'))
    t.after(()=>rmSync(root,{recursive:true,force:true}))
    const source=await composite(join(root,'42-direct'),42,false)
    save(join(root,'summary.json'),[source])
    const patterns=[['plan_spatial_edit','INVALID_ARGUMENT'],['plan_material_edit','UNKNOWN_TOOL'],
      ['execute_plan','APPROVAL_REQUIRED'],['verify_candidate','GEOMETRY_MISMATCH']]
      .map(([tool,code])=>({tool,code,id:code,domain:'blender',fields:['meters'],hits:[{}]}))
    const row=await blenderCase({version:'amp.gaps.v1',patterns},root,42)
    const [,blocked,recover]=row.trials
    assert.equal(blocked.score.published,false)
    assert.equal(recover.score.verified,true)
    assert.equal(recover.history[row.failedTurn-1].response.code,'MATERIAL_MISMATCH')
    assert.ok(row.initial.instruction.includes(JSON.stringify(row.rgb)))
    assert.ok(recover.history.some(h=>h.response.nextStage==='material'))
  })
