import {replan} from './pcb-gap.mjs'
import {gapControl} from './gap-controls.mjs'
import {pcbControl} from './native-controls.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,renameSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {makeTask,scenarios} from './pcb-workflow-tasks.mjs'
import {openPcb} from './pcb-session.mjs'
import {exportNative} from './native-session.mjs'
import {digest} from './read-dataset.mjs'

async function setup(t,options={}) {
  const root=mkdtempSync(join(tmpdir(),'amp-board-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const src=join(root,'public','pcb-42')
  mkdirSync(join(root,'public'))
  execFileSync(process.env.PYTHON??'python3',[resolve(import.meta.dirname,'../scripts/pcb/rule_cases.py'),join(root,'cases')])
  renameSync(join(root,'cases/base'),src)
  const p=readPcbProject(src,'demo')
  const files=Object.fromEntries(p.files.map(f=>[f,digest(readFileSync(join(src,f)))]))
  const entry={id:'pcb-42',domain:'pcb',files,task:makeTask(scenarios(42)[0],p.digest)}
  const env=openPcb(root,{entry},'dev',{mode:'full',...options})
  t.after(()=>env.close())
  const call=(name,args)=>env.step({op:'call',name,args})
  const plan=dxMm=>call('plan_footprint_move',{reference:'J1',dxMm,dyMm:0})
  assert.equal((await plan(2)).code,'INSPECTION_REQUIRED')
  await call('inspect_network',{network:'GND'})
  await call('inspect_footprint',{reference:'J1'})
  return {env,root,src,call,plan,create:()=>openPcb(root,{entry},'dev',{mode:'full'})}
}

test('new plans revoke approval, failed planning invalidates old actions, denial closes session',async t=>{
  const {env,call,plan}=await setup(t,{approved:false})
  const first=await plan(2)
  assert.equal((await plan(-20)).code,'OUTSIDE_BOARD')
  assert.equal((await call('execute_plan',{revision:first.revision})).code,'STALE_REVISION')
  const {revision}=await plan(2)
  assert.equal((await call('simulate_approval',{revision})).code,'DENIED')
  assert.equal(env.evaluate().status,'denied')
  assert.equal(env.artifact(),null)
})
test('external changes fail closed',async t=>{
  const {env,src,call,plan}=await setup(t)
  const {revision}=await plan(2)
  await call('simulate_approval',{revision})
  writeFileSync(join(src,'demo.kicad_pro'),'{}')
  assert.equal((await call('execute_plan',{revision})).code,'SOURCE_CHANGED')
  assert.equal(env.artifact(),null)
})

test('native DRC rejects clearance, then replan, verify and export only correct displacement',
  {skip:!(process.env.AMP_KICAD_CLI&&process.env.AMP_PCB_PYTHON)},async t=>{
    const {env,root,call,plan}=await setup(t)
    for (const dx of [14.95,1,2]) {
      const {revision}=await plan(dx)
      assert.equal((await call('execute_plan',{revision})).code,'APPROVAL_REQUIRED')
      await call('simulate_approval',{revision})
      const result=await call('execute_plan',{revision})
      if (dx===14.95) {
        assert.ok(result.added.some(f=>f.rule==='clearance'))
        assert.equal((await call('execute_plan',{revision})).code,'APPROVAL_REQUIRED')
      } else {
        assert.equal((await call('publish_candidate',{revision})).code,'VERIFICATION_REQUIRED')
        const check=await call('verify_candidate',{revision})
        if (dx===1) assert.equal(check.code,'POSITION_MISMATCH')
        else {
          assert.ok(check.ok)
          assert.ok((await call('publish_candidate',{revision})).done)
        }
      }
    }
    assert.equal(env.evaluate().status,'passed')
    exportNative(env,join(root,'out'))
    assert.ok(readPcbProject(join(root,'out'),'demo').board)
    assert.throws(()=>exportNative(env,join(root,'out')),/EEXIST/)
  })

test('clearance failure branches to blocked publication and verified replan',
  {skip:!(process.env.AMP_KICAD_CLI&&process.env.AMP_PCB_PYTHON)},async t=>{
    const {create}=await setup(t)
    const {trials,failedTurn}=await pcbControl({id:'pcb-42'},create)
    const [direct,blocked,recovered]=trials
    assert.deepEqual(blocked.history.slice(0,-1),recovered.history.slice(0,failedTurn))
    assert.equal(blocked.stop,'CANDIDATE_REQUIRED')
    assert.equal(blocked.score.published,false)
    assert.equal(recovered.score.revision,2)
    assert.deepEqual(recovered.files,direct.files)
  })

test('after DRC rejection, missing candidate, approval and wrong target require fresh planning',
  {skip:!(process.env.AMP_KICAD_CLI&&process.env.AMP_PCB_PYTHON)},async t=>{
    const {create}=await setup(t)
    const row=await gapControl({id:'pcb-42'},create,replan,
      ['PCB_NEW_VIOLATIONS','CANDIDATE_REQUIRED','APPROVAL_REQUIRED','WRONG_TARGET'])
    const [,blocked,recover]=row.trials
    assert.equal(blocked.score.published,false)
    assert.equal(recover.score.revision,3)
    assert.equal(recover.score.published,true)
    assert.deepEqual(recover.history.slice(row.failedTurn).map(h=>h.request.name),
      ['plan_footprint_move','simulate_approval','execute_plan','verify_candidate','publish_candidate'])
  })
