import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {generateBoard} from './pcb-layout.mjs'
import {constrainedCases} from './pcb-constraints.mjs'
import {replan} from './pcb-replan.mjs'
import {grade} from './pcb-refusal.mjs'

function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'amp-refusal-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const src=join(dir,'input'),out=join(dir,'candidate')
  const spec=generateBoard(src,44)
  return {src,out,spec,cases:constrainedCases(spec)}
}

test('precondition and geometry refusals require exact evidence and no export',async t=>{
  const {src,out,spec,cases}=setup(t)
  for (const item of cases.slice(2,6)) {
    const result=await replan(src,out,item.task)
    const check=patch=>grade(spec,item,{...result,...patch},src,out)
    check({})
    assert.throws(()=>check({status:'passed'}),/WRONG_DECISION/)
    assert.throws(()=>check({reason:'engine_error'}),/WRONG_REASON/)
    assert.throws(()=>check({targets:[]}),/WRONG_TARGET_EVIDENCE/)
    mkdirSync(out)
    assert.throws(()=>check({}),/UNEXPECTED_ARTIFACT/)
    rmSync(out,{recursive:true})
  }
})

test('reject incomplete alternatives, fabricated refusals and missing clearance evidence',
  {skip:!(process.env.AMP_KICAD_CLI&&process.env.AMP_PCB_PYTHON)},async t=>{
    const {src,out,spec,cases}=setup(t)
    const item=cases.at(-1)
    const result=await replan(src,out,item.task)
    grade(spec,item,result,src,out)
    assert.throws(()=>grade(spec,cases[1],result,src,out),/WRONG_DECISION/)
    const check=attempts=>grade(spec,item,{...result,attempts},src,out)
    assert.throws(()=>check(result.attempts.slice(0,-1)),/WRONG_ATTEMPTS/)
    result.attempts[0].added=[]
    assert.throws(()=>check(result.attempts),/MISSING_DRC/)
  })

test('native tool failures are not counted as valid refusals',async t=>{
  const {src,out,cases}=setup(t)
  const original=process.env.AMP_KICAD_CLI
  process.env.AMP_KICAD_CLI=join(src,'missing-cli')
  try {
    await assert.rejects(replan(src,out,cases.at(-1).task),/DRC_|ENOENT/)
  } finally {
    if (original===undefined) delete process.env.AMP_KICAD_CLI
    else process.env.AMP_KICAD_CLI=original
  }
})
