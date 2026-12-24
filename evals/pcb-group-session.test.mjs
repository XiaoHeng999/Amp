import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {generateBoard} from './pcb-layout.mjs'
import {constrainedCases} from './pcb-constraints.mjs'
import {save} from './recovery-suite.mjs'
import {benchmark} from './agent-session.mjs'
import {playGroup} from './pcb-group-baseline.mjs'

function setup(t,index,options={}) {
  const base=mkdtempSync(join(tmpdir(),'amp-group-api-'))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const root=join(base,'42')
  mkdirSync(root)
  const {task}=constrainedCases(generateBoard(join(root,'input'),42))[index]
  mkdirSync(join(root,task.id))
  save(join(root,task.id,'task.json'),task)
  save(join(base,'summary.json'),{rows:[{id:task.id}]})
  const suite=benchmark(base,'groups')
  assert.throws(()=>suite.create('../bad'),/UNKNOWN_OR_UNSUPPORTED/)
  const env=suite.create(task.id,options)
  t.after(()=>env.close())
  const call=(name,args={})=>env.step({op:'call',name,args})
  return {env,task,call}
}
test('enforce target order, priority, inspection and single-revision approvals',async t=>{
  const {call,task,env}=setup(t,1,{mode:'full'})
  const plan=(i,references=['J2','J1'])=>call('plan_group_move',{references,dxMm:task.alternatives[i].dxMm})
  assert.equal((await plan(0)).code,'INSPECTION_REQUIRED')
  await call('inspect_group')
  assert.equal((await call('report_blocker',{reason:'exhausted'})).code,'NO_EVIDENCE')
  assert.equal((await plan(1)).code,'WRONG_PRIORITY')
  assert.equal((await plan(0,['J1','J2'])).code,'WRONG_GROUP')
  const {revision}=await plan(0)
  assert.equal((await call('execute_plan',{revision})).code,'APPROVAL_REQUIRED')
  await call('simulate_approval',{revision})
  await plan(0)
  assert.equal((await call('execute_plan',{revision})).code,'STALE_REVISION')
  assert.equal(env.artifact(),null)
})
test('correct refusal passes scoring without artifact and reset removes decision',async t=>{
  const {env}=setup(t,2)
  await playGroup(env)
  assert.equal(env.evaluate().decision,'refused')
  assert.equal(env.evaluate().status,'passed')
  assert.equal(env.artifact(),null)
  env.reset()
  assert.equal(env.evaluate().decision,undefined)
})
test('progressive baseline retries real DRC error before delivery',
  {skip:!(process.env.AMP_KICAD_CLI&&process.env.AMP_PCB_PYTHON)},async t=>{
    const {env}=setup(t,1)
    await playGroup(env)
    assert.equal(env.evaluate().decision,'delivered')
    assert.equal(env.evaluate().proposals,2)
    assert.ok(env.artifact()['demo.kicad_pcb'].length>0)
  })
