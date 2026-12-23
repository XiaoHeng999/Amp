import {test} from 'node:test'
import assert from 'node:assert/strict'
import {session} from './agent-disclosure.mjs'

test('disclosure is local, idempotent and cannot authorize a distractor',()=>{
  const a=session('search',{distractors:true}),b=session('search')
  const args={subject:'P',field:'module'}
  assert.ok(a.list().every(t=>!t.inputSchema))
  assert.equal(a.check('find_latest',args).code,'SCHEMA_REQUIRED')
  a.describe('find_latest').inputSchema.required.length=0
  a.describe('find_latest')
  assert.equal(a.metrics().disclosures,1)
  assert.equal(a.check('find_latest',{}).code,'INVALID_ARGUMENT')
  assert.equal(b.check('find_latest',args).code,'SCHEMA_REQUIRED')
  assert.ok(a.check('find_latest',args).ok)
  a.describe('find_archived')
  assert.equal(a.check('find_archived',{}).code,'TOOL_UNAVAILABLE')
  assert.equal(b.describe('find_archived').code,'UNKNOWN_TOOL')
})
test('full disclosure preserves scope and invalid calls consume the budget',()=>{
  const s=session('pcb',{mode:'full',limit:2,allowed:['inspect_board']})
  assert.equal(s.check('final_report',{}).code,'TOOL_UNAVAILABLE')
  assert.ok(s.check('inspect_board',{stem:'demo'}).ok)
  assert.equal(s.check('inspect_board',{stem:'demo'}).code,'BUDGET_EXHAUSTED')
  assert.equal(s.metrics().rejected,2)
})
