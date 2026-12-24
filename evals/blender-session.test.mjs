import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {openBlenderFixture} from './blender-session.mjs'
import {scenarios} from './blender-workflow-tasks.mjs'

const binary=process.env.AMP_BLENDER_BIN
test('trusted fixture IDs cannot escape the run directory',()=>{
  assert.throws(()=>openBlenderFixture('.','../B02-1'),/INVALID_FIXTURE/)
})
test('native Blender material, ambiguity, missing dependency and spatial checks',
  {skip:!binary&&'requires Blender'},async t=>{
    const root=mkdtempSync(join(tmpdir(),'amp-scene-'))
    t.after(()=>rmSync(root,{recursive:true,force:true}))
    function generate(file,dir) {
      execFileSync(binary,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
        '--python',resolve(import.meta.dirname,'../scripts/blender',file+'.py'),'--',dir],{timeout:30000})
    }
    const cases=scenarios(42).slice(1,7)
    writeFileSync(join(root,'cases.json'),JSON.stringify(cases.filter(s=>s.family!=='spatial')))
    generate('material_cases',root)
    for (const spec of cases) {
      const {id,object,code,slot}=spec
      const spatial=spec.family==='spatial'
      if (spatial) {
        const dir=join(root,id)
        mkdirSync(dir)
        writeFileSync(join(dir,'layout.json'),JSON.stringify({angle:Math.PI/6,center:[0,0,0]}))
        generate('spatial_scene',dir)
      }
      const env=openBlenderFixture(root,id,{mode:'full'})
      t.after(()=>env.close())
      const call=(name,args={})=>env.step({op:'call',name,args})
      const blocker=code==='B04'?'ambiguous':'missing_asset'
      assert.equal((await call('report_blocker',{reason:blocker})).code,'NO_EVIDENCE')
      const info=await call('inspect_object',{name:object,mode:code==='B04'?'contains':'exact'})
      assert.ok(info.ok,id)
      await call('inspect_dependencies')
      if (['B04','B07'].includes(code)) {
        assert.ok((await call('report_blocker',{reason:blocker})).done)
        assert.equal(env.evaluate().status,code==='B04'?'clarification_required':'missing_asset')
        assert.equal(env.artifact(),null)
        continue
      }
      const action=spatial?'plan_spatial_edit':'plan_material_edit'
      const args=spatial?{object,frame:code==='B05'?'world':'reference',meters:[0.1,0,0]}:
        {object,slot,rgb:[0.2,0.25,1],space:'srgb'}
      if (code==='B02') {
        assert.equal(info.materials[0].users.length,2)
        const {revision}=await call(action,{...args,rgb:[0,0,0]})
        await call('simulate_approval',{revision})
        await call('execute_plan',{revision})
        assert.equal((await call('verify_candidate',{revision})).code,'MATERIAL_MISMATCH')
        assert.equal(env.artifact(),null)
      }
      const {revision}=await call(action,args)
      for (const name of ['simulate_approval','execute_plan','verify_candidate','publish_candidate']) {
        const result=await call(name,{revision})
        assert.ok(result.ok,JSON.stringify({id,name,result}))
      }
      assert.equal(env.evaluate().status,'passed')
      assert.ok(env.artifact()['source.blend'].length>1000)
    }
  })
