import assert from 'node:assert/strict'
import {playNative} from './interactive-benchmark.mjs'
import {fingerprint} from './native-duplicates.mjs'

export async function resumeNative(create,prefix,code) {
  const env=create()
  try {
    assert.equal(prefix.at(-1)?.response.code,code,'EXPECTED_FAILURE')
    for (const {request,response} of prefix)
      assert.deepEqual(await env.step(request),response,'REPLAY_CHANGED')
    assert.equal(env.score().status,'running')
    assert.equal(env.artifact(),null)
    return {...env,initial:{...env.initial,history:env.trace(),remaining:env.initial.limit-prefix.length}}
  } catch(error) {env.close();throw error}
}

export async function nativeControl(meta,create,policy,code,blockedCode) {
  async function solve(retry) {
    const env=create()
    try {
      await policy({initial:env.initial,step:env.step},retry)
      assert.equal(env.score().status,'passed')
      assert.ok(env.score().verified&&env.score().published)
      const files=Object.keys(env.artifact())
      assert.ok(files.length)
      return {policy:retry?'recover':'direct',history:env.trace(),score:env.score(),files}
    } finally {env.close()}
  }
  const direct=await solve(false),recover=await solve(true)
  assert.ok(direct.history.every(h=>h.response.ok))
  const failure=recover.history.find(h=>!h.response.ok)
  assert.equal(failure?.response.code,code)
  const prefix=recover.history.slice(0,failure.turn)
  const env=await resumeNative(create,prefix,code)
  try {
    const revision=env.score().revision
    const result=await env.step({op:'call',name:'publish_candidate',args:{revision}})
    assert.equal(result.code,blockedCode)
    assert.equal(env.artifact(),null)
    env.close()
    const blocked={policy:'premature_publish',history:env.trace(),score:env.score(),stop:blockedCode}
    const {history,remaining,...initial}=env.initial
    return {version:'amp.native.control.v1',key:fingerprint(meta),...meta,initial,failedTurn:failure.turn,
      trials:[direct,blocked,recover]}
  } finally {env.close()}
}

export const pcbControl=(meta,create)=>nativeControl(meta,create,playNative,'PCB_NEW_VIOLATIONS','CANDIDATE_REQUIRED')
