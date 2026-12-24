import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {generateBoard} from './pcb-layout.mjs'
import {constrainedCases} from './pcb-constraints.mjs'
import {replan} from './pcb-replan.mjs'

test('real clearance feedback retries from source and publishes the first feasible option',
  {skip:!(process.env.AMP_KICAD_CLI&&process.env.AMP_PCB_PYTHON)},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'amp-replan-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const src=join(dir,'input'),out=join(dir,'candidate')
    const cases=constrainedCases(generateBoard(src,42))
    const {task,oracle}=cases[1]
    await assert.rejects(replan(src,out,{...task,sourceDigest:'stale'}),/PCB_CHANGED/)
    const refused=await replan(src,out,cases.at(-1).task)
    assert.equal(refused.reason,'exhausted')
    assert.deepEqual(refused.attempts.map(a=>a.reason),cases.at(-1).oracle.reasons)
    assert.equal(existsSync(out),false)
    const result=await replan(src,out,task)
    assert.deepEqual(result.attempts.map(a=>a.reason),oracle.reasons)
    assert.ok(result.attempts[0].added.some(v=>v.rule==='clearance'))
    assert.deepEqual(result.attempts[1].steps.map(s=>s.to),oracle.positions.map(({xMm,yMm})=>({xMm,yMm})))
    await assert.rejects(replan(src,out,task),/OUTPUT_EXISTS/)
  })
