import {test} from 'node:test'
import assert from 'node:assert/strict'
import {lineage} from './native-lineage.mjs'
import {variants} from './native-synthesis.mjs'
import {makeTask,scenarios} from './pcb-workflow-tasks.mjs'

const entry={id:'pcb-42',domain:'pcb',task:makeTask(scenarios(42)[0],'a'.repeat(64))}
const source={entry,split:'dev',primary:'primary'}
const v=variants(entry,42,1)[0]
const pair={id:v.id,domain:'pcb',split:'dev',profile:'chain',provenance:v.provenance,
  initial:{instruction:v.entry.task.instruction}}
test('check source package independently of claimed provenance',()=>{
  assert.deepEqual(lineage([pair],[source]),[])
  for (const patch of [{split:'test'},{initial:{instruction:'wrong'}},
    {provenance:{...pair.provenance,sourceDigest:'other'}}])
    assert.equal(lineage([{...pair,...patch}],[source]).length,1)
  assert.equal(lineage([pair,pair],[source])[0].code,'CONFLICTING_PAIR')
})
test('also detect renamed copies and shared primary files across packages',()=>{
  const copy={...source,split:'confirm',entry:{...entry,id:'other'}}
  assert.deepEqual(lineage([pair],[source,copy]).map(i=>i.field),['sourceDigest','primary'])
})
