import {test} from 'node:test'
import assert from 'node:assert/strict'
import {render,checkPrompts,splits} from './agent-prompts.mjs'
import {makeTask,scenarios} from './pcb-workflow-tasks.mjs'

test('distinct instructions keep signed displacement, units and approval checks',()=>{
  const task=makeTask(scenarios(42)[1],'a'.repeat(64))
  const entry={domain:'pcb',task}
  for (const split of splits) {
    const text=render(entry,split)
    for (const word of ['J1','GND','-1.5','2','mm','审批','DRC']) assert.ok(text.includes(word))
  }
  const parts={dev:[entry],test:[entry],confirm:[entry]}
  assert.equal(checkPrompts(parts).confirm.templates,1)
  parts.dev=[{...entry,task:{...task,instruction:render(entry,'confirm')}}]
  assert.throws(()=>checkPrompts(parts),/PROMPT_OVERLAP/)
})
test('unknown generators fail closed and code prompts preserve all constants',()=>{
  const entry={domain:'code',task:{id:'repo-7',instruction:'n × 8 + 4 以及该值是否不超过 102。'}}
  for (const split of splits) assert.deepEqual(render(entry,split).match(/\d+/g).sort(),['102','4','8'])
  entry.task.instruction='incomplete'
  assert.throws(()=>render(entry,'confirm'),/FORMULA/)
})
