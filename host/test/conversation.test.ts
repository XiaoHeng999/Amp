import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseConversationRequest } from '../src/conversations/protocol.js'

await test('15.A02 validate conversation commands and disallow role spoofing', () => {
  const fixture: unknown = JSON.parse(readFileSync(new URL('../../../contracts/examples/conversation.json',import.meta.url),'utf8'))
  assert.ok(fixture && typeof fixture === 'object' && 'request' in fixture)
  const request = parseConversationRequest(fixture.request)
  assert.deepEqual(request,fixture.request)
  for (const patch of [{version:2},{requestId:''},{branchId:null},{command:'turn.overwrite'},{role:'assistant'},
    {revision:-1},{parts:[{kind:'html'}]},{parts:[{kind:'text',text:' '}]}]) {
    assert.throws(() => parseConversationRequest({...request,...patch}),/INVALID_REQUEST/)
  }
})
