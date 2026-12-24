import {test} from 'node:test'
import assert from 'node:assert/strict'
import {variants} from './native-synthesis.mjs'
import {makeTask,scenarios} from './pcb-workflow-tasks.mjs'
import {makeTask as scene,scenarios as scenes} from './blender-workflow-tasks.mjs'
import {render,splits} from './agent-prompts.mjs'

for (const domain of ['pcb','blender']) test(domain+' variants preserve source and synchronize all prompts',()=>{
  const hash='a'.repeat(64)
  const source={id:domain+'-42',domain,task:domain==='pcb'?makeTask(scenarios(42)[0],hash):scene(scenes(42)[1],hash)}
  const original=structuredClone(source)
  const list=variants(source,42,16)
  assert.deepEqual(list,variants(source,42,16))
  assert.deepEqual(source,original)
  assert.equal(new Set(list.map(v=>v.id)).size,16)
  assert.equal(new Set(list.map(v=>JSON.stringify(v.provenance.params))).size,16)
  for (const {entry,provenance:{params}} of list) {
    assert.equal(entry.task.sourceDigest,hash)
    for (const split of splits) assert.ok(render(entry,split).includes(params.rgb?
      JSON.stringify(params.rgb):'('+params.dxMm+', '+params.dyMm+') mm'))
  }
  for (const args of [[-1,1],[0,0],[1,17],[1,1.5]]) assert.throws(()=>variants(source,...args),/INVALID_SYNTHESIS/)
})
