import {test} from 'node:test'
import assert from 'node:assert/strict'
import {assess} from './native-quality.mjs'
import {variants} from './native-synthesis.mjs'
import {render} from './agent-prompts.mjs'
import {makeTask,scenarios} from './blender-workflow-tasks.mjs'

test('renamed scene targets with the same edit flag cross-split overlap',()=>{
  const catalog=['dev','test'].map((split,i)=>({split,primary:String(i),entry:{
    id:'blender-'+i,domain:'blender',task:makeTask(scenarios(i)[1],String(i).repeat(64))}}))
  const pairs=catalog.map(({entry,split})=>{
    const {id,provenance,entry:task}=variants(entry,42,1)[0]
    const name=entry.task.edit.object
    const inspect=(name,data)=>({request:{op:'call',name},response:{ok:true,...data}})
    return {id,provenance,split,domain:'blender',initial:{instruction:render(task,split)},
      profile:'chain',errors:[],direct:[inspect('inspect_scene',{objects:[[name,'MESH']]}),
        inspect('inspect_dependencies',{missing:[]}),inspect('inspect_object',{matches:[name],materials:[]})]}
  })
  const {report}=assess([...pairs,pairs[0]],catalog)
  assert.equal(report.retained,2)
  assert.equal(report.domains.blender.structures,1)
  assert.equal(report.crossSplitNearGroups,1)
  assert.equal(report.passed,true)
  assert.equal(assess(pairs,catalog,true).report.passed,false)
  assert.equal(assess(pairs,[]).report.passed,false)
  assert.throws(()=>assess([],catalog),/EMPTY_DATASET/)
})
