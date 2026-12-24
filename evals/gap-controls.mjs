import assert from 'node:assert/strict'
import {fingerprint} from './native-duplicates.mjs'

// Execute each branch in a fresh environment. Never replay raw model arguments.
export async function gapControl(meta,create,play,expected) {
  let initial
  async function run(policy,prefix) {
    const env=create()
    try {
      initial??=env.initial
      assert.deepEqual(env.initial,initial,'INITIAL_CHANGED')
      if (prefix) {
        for (const {request,response} of prefix)
          assert.deepEqual(await env.step(request),response,'PREFIX_CHANGED')
        assert.equal(env.score().status,'running')
        assert.ok(!env.artifact?.())
        env.close()
      } else {
        await play({initial:env.initial,step:env.step},policy==='recover')
        assert.equal(env.score().status,'passed')
        if (meta.domain==='code') {
          const score=env.score()
          assert.ok(score.published&&score.passedRevision===score.revision&&env.artifact())
        } else if (env.artifact) assert.ok(env.score().verified&&env.artifact())
      }
      return {policy,history:env.trace(),score:env.score()}
    } finally {env.close()}
  }
  const direct=await run('direct')
  assert.ok(direct.history.every(h=>h.response.ok))
  const recover=await run('recover')
  const errors=recover.history.filter(h=>!h.response.ok)
  assert.deepEqual(errors.map(h=>h.response.code),expected,'FAULT_CHANGED')
  const failedTurn=errors.at(-1).turn
  const blocked=await run('stop_after_rejection',recover.history.slice(0,failedTurn))
  return {version:'amp.gap.control.v1',key:fingerprint(meta),...meta,initial,failedTurn,trials:[direct,blocked,recover]}
}
