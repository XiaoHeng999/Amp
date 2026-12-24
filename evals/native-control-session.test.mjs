import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resumeNative} from './native-controls.mjs'
import {openControl} from './native-control-session.mjs'
import {fingerprint} from './native-duplicates.mjs'

test('reject changed identity and inconsistent branches before opening native files',async()=>{
  const meta={id:'pcb-1',domain:'pcb',split:'dev',source:'a'}
  const row={...meta,key:fingerprint(meta),failedTurn:1,trials:[{}, {history:[1,2]}, {history:[3]}]}
  await assert.rejects(openControl('',{...row,source:'b'}),/INVALID_KEY/)
  await assert.rejects(openControl('',row),/PREFIX_CHANGED/)
})
test('clean up the native workspace when replay diverges',async()=>{
  let closed=false
  const create=()=>({step:async()=>({ok:true}),close:()=>{closed=true}})
  await assert.rejects(resumeNative(create,[{request:{},response:{ok:false,code:'X'}}],'X'),/REPLAY_CHANGED/)
  assert.ok(closed)
})
