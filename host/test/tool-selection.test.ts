import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectRunTools } from '../src/tools/selection.js'
import { defaultRunPermissions } from '../src/tools/dispatcher.js'

import { exercise } from './tool-selection-fixture.js'

await test('17.05a ordinary, plan and checked requests expose only their authorized phase', () => {
  const all = defaultRunPermissions()
  assert.deepEqual(selectRunTools(false, undefined, all).names, ['read_file', 'propose_file'])
  assert.deepEqual(selectRunTools(true, undefined, all).names, ['read_file', 'propose_file', 'ask_user'])
  for (const planned of [false, true]) {
    assert.deepEqual(selectRunTools(planned, ['a','b'], all).names, ['read_file'])
    assert.deepEqual(selectRunTools(planned, [], all).names, ['propose_file'])
    assert.deepEqual(selectRunTools(planned, [], new Set(['workspace.read'])).names, [])
    assert.deepEqual(selectRunTools(planned, ['a'], new Set(['workspace.propose'])).names, [])
  }
  assert.deepEqual(selectRunTools(false, undefined, new Set(['interaction.ask'])).names, [])
  assert.deepEqual(selectRunTools(true, undefined, new Set(['interaction.ask'])).names, ['ask_user'])
})

await test('17.05a refresh permissions every request and stop before calling a model with no permitted tool', async () => {
  const permissions = new Set(defaultRunPermissions())
  const run = await exercise([['read_file'], ['read_file']], permissions, false, () => { permissions.delete('workspace.propose') })
  assert.deepEqual(run.offered, [['read_file', 'propose_file'], ['read_file']])
  const blocked = await exercise([['read_file']], new Set(['workspace.propose']), true)
  assert.deepEqual(blocked.offered, [])
  assert.equal(blocked.result.reason, 'NO_AVAILABLE_TOOLS')
  assert.equal(blocked.dispatches, 0)
})

await test('17.05b a later tool cannot use a stage unlocked by the same reply', async () => {
  const run = await exercise([['read_file', 'propose_file'], ['propose_file']], new Set(defaultRunPermissions()), true)
  assert.deepEqual(run.offered, [['read_file'], ['propose_file']])
  assert.equal(run.blocked, 1)
  assert.equal(run.dispatches, 2)
  assert.equal(run.checks, 1)
  assert.equal(run.approvals, 1)
})

await test('17.05b stale reads and premature proposals do not reach a handler', async () => {
  const run = await exercise([['propose_file'], ['read_file','read_file'], ['read_file'], ['propose_file']],
    new Set(defaultRunPermissions()), true)
  assert.deepEqual(run.offered, [['read_file'], ['read_file'], ['propose_file'], ['propose_file']])
  assert.equal(run.reads, 1)
  assert.equal(run.blocked, 3)
  assert.equal(run.dispatches, 2)
  assert.equal(run.checks, 1)
  assert.equal(run.approvals, 1)
})

await test('17.05b permission changes cannot expand an issued request or bypass revocation', async () => {
  for (const granted of [false, true]) {
    const permissions = new Set(['workspace.read'])
    if (granted) permissions.add('workspace.propose')
    const run = await exercise([['propose_file']], permissions, false, () => {
      if (granted) permissions.delete('workspace.propose')
      else permissions.add('workspace.propose')
    })
    assert.equal(run.blocked, 1)
    assert.equal(run.dispatches, 0)
    assert.equal(run.approvals, 0)
  }
})

await test('17.05b a checked plan cannot pause through a hidden ask_user call', async () => {
  const run = await exercise([['ask_user'], ['read_file'], ['propose_file']], new Set(defaultRunPermissions()), true, undefined, true)
  assert.deepEqual(run.offered, [['read_file'], ['read_file'], ['propose_file']])
  assert.equal(run.questions, 0)
  assert.equal(run.blocked, 1)
  assert.equal(run.approvals, 1)
})

await test('17.09c only directory exploration suggests line ranges at the model boundary', async () => {
  for (const checked of [false,true]) {
    const run = await exercise([['read_file'],['propose_file']],new Set(defaultRunPermissions()),checked,undefined,'explore')
    assert.equal(run.approvals,1)
    const first = run.prompts[0] ?? ''
    if (checked) {
      assert.doesNotMatch(first,/start_line|summary=true/)
      assert.deepEqual(run.offered,[['read_file'],['propose_file']])
    } else {
      assert.match(first,/search_text.*start_line.*end_line.*summary=true/)
      assert.doesNotMatch(first,/the JSON text field is the complete source/)
    }
  }
})

await test('17.12e2 patch requires a previous request read and pauses with exactly one draft',async()=>{
  const run=await exercise([['read_file','propose_patch'],['propose_patch','propose_patch']],new Set(defaultRunPermissions()),false,undefined,'patch')
  assert.deepEqual(run.offered,[['read_file'],['read_file','propose_patch']])
  assert.equal(run.result.candidate?.version,1)
  assert.equal(run.result.status,'waiting')
  assert.equal(run.approvals,0)
  assert.ok(run.blocked>=1)
  assert.ok(run.prompts.every(p=>p.includes('Draft only')))
  assert.match(run.prompts[0]??'',/read_file with just the authorized target/)
  assert.match(run.prompts[1]??'',/Reuse the target read.*propose_patch.*Reread if stale/)
})

await test('17.12e2 revoked proposal permission prevents draft after read',async()=>{
  const permissions=new Set(defaultRunPermissions())
  const run=await exercise([['read_file'],['propose_patch']],permissions,false,i=>{if(i===1) permissions.delete('workspace.propose')},'patch')
  assert.equal(run.result.candidate,undefined)
  assert.equal(run.approvals,0)
  assert.equal(run.result.status,'failed')
})

await test('17.13b explicit revision must preview, then read the current target before editing',async()=>{
  const run=await exercise([['preview_diff','read_file'],['read_file'],['propose_patch']],new Set(defaultRunPermissions()),false,undefined,'revision')
  assert.deepEqual(run.offered,[['preview_diff'],['read_file'],['read_file','propose_patch']])
  assert.equal(run.result.candidate?.version,2)
  assert.equal(run.approvals,0)
  assert.equal(run.blocked,1)
})
await test('17.13b revoked read permission denies a declared preview',async()=>{
  const permissions=new Set(defaultRunPermissions())
  const run=await exercise([['preview_diff']],permissions,false,()=>permissions.delete('workspace.read'),'revision')
  assert.equal(run.dispatches,0)
  assert.equal(run.blocked,1)
  assert.equal(run.result.status,'failed')
})

await test('17.15c only a later request can submit the candidate once',async()=>{
  const run=await exercise([['read_file'],['propose_patch','submit_changes'],['submit_changes','submit_changes']],new Set(defaultRunPermissions()),false,undefined,'submit')
  assert.deepEqual(run.offered,[['read_file'],['read_file','propose_patch'],['submit_changes']])
  assert.ok(run.blocked>=1)
  assert.equal(run.approvals,1)
  assert.ok(run.result.actionId)
  assert.equal(run.result.candidate,undefined)
})
await test('17.15c revoked submission permission blocks a declared call',async()=>{
  const permissions=new Set(defaultRunPermissions())
  const run=await exercise([['read_file'],['propose_patch'],['submit_changes']],permissions,false,i=>{
    if(i===2) permissions.delete('workspace.submit')
  },'submit')
  assert.equal(run.approvals,0)
  assert.equal(run.blocked,1)
})
await test('17.15c budget exhaustion leaves a ready draft for manual submission',async()=>{
  const run=await exercise([['read_file'],['propose_patch']],new Set(defaultRunPermissions()),false,undefined,'submit')
  assert.equal(run.result.reason,'SUBMISSION_TURN_LIMIT')
  assert.equal(run.result.candidate?.version,1)
  assert.equal(run.approvals,0)
})

await test('17.18 a scoped exploration can propose or ask on its last turn without stale reads',async()=>{
  const permissions=new Set(defaultRunPermissions())
  const run=await exercise([['read_file'],['read_file','ask_user']],permissions,false,undefined,'explore')
  assert.match(run.prompts[0]??'',/including this one: 2/)
  assert.match(run.prompts[1]??'',/Final turn/)
  assert.deepEqual(run.offered[1],['propose_file','ask_user'])
  assert.equal(run.blocked,1)
  assert.equal(run.questions,1)
  assert.equal(run.approvals,0)
  const only=await exercise([['read_file']],new Set(['workspace.read']),false,undefined,'explore')
  assert.ok(only.offered[0]?.includes('read_file'))
  assert.doesNotMatch(only.prompts[0]??'',/Final turn/)
})
