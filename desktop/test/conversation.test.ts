import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import type { AmpBridge } from '../shared/host-status'

test('15.A02 sandbox preload rejects malformed messages and isolates unknown blocks', async () => {
  const fixture: unknown = JSON.parse(readFileSync(join(__dirname,'../../../contracts/examples/conversation.json'),'utf8'))
  assert.ok(fixture && typeof fixture === 'object' && 'snapshot' in fixture && 'events' in fixture)
  let response = fixture.snapshot
  let exposed: AmpBridge | undefined
  const contextBridge = {exposeInMainWorld(_name:string,api:AmpBridge) { exposed = api }}
  const ipcRenderer = {invoke: () => Promise.resolve(response)}
  runInNewContext(readFileSync(join(__dirname,'../electron/preload.js'),'utf8'),{
    exports:{}, require:(name:string) => { assert.equal(name,'electron'); return {contextBridge,ipcRenderer} }
  })
  assert.ok(exposed)
  const api = exposed
  const read = () => api.conversation('root',{version:1,command:'conversation.snapshot',conversationId:'c',before:null,limit:10})
  const snapshot = await read()
  assert.ok(snapshot.kind === 'snapshot')
  assert.equal(snapshot.messages[0]?.parts[1]?.kind,'unsupported')
  for (const patch of [{role:'owner'},{id:null},{parts:[{kind:'text',text:2}]}]) {
    response = {...snapshot,messages:[{...snapshot.messages[0],...patch}]}
    await assert.rejects(read(),/Invalid conversation/)
  }
  response = fixture.events
  assert.equal((await api.conversation('root',{version:1,command:'conversation.events',conversationId:'c',after:1,limit:1})).kind,'events')
}).catch((error:unknown) => {throw error})
