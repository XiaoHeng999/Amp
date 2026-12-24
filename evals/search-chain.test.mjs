import {test} from 'node:test'
import assert from 'node:assert/strict'
import {challenge,designChain} from './search-chain.mjs'
import {searchEnvironment} from './search-session.mjs'

test('same oracle across traps, accepted wrong queries and successful recovery',()=>{
  for (const seed of [90000,90001,90002]) for (const hop of [2,3]) {
    const plain=challenge(seed,hop,false),bait=challenge(seed,hop,true)
    assert.deepEqual(bait,challenge(seed,hop,true))
    assert.deepEqual(plain.task.answer,bait.task.answer)
    for (const row of [plain,bait]) {
      const [direct,stale,recovery]=row.trials
      assert.equal(stale.history[hop-1].response.records.length,Number(row.trap))
      assert.equal(stale.score.status,'missing_evidence')
      assert.equal(recovery.score.turns,direct.score.turns+1)
      assert.deepEqual(recovery.history.at(-1).request.args,row.task.answer)
    }
  }
})
test('guessed correct answer still requires all three queries',()=>{
  const {instruction,docs,required,answer}=designChain(5,2,true)
  const env=searchEnvironment(instruction,docs,required,answer,{mode:'full'})
  env.step({op:'call',name:'submit_answer',args:answer})
  assert.equal(env.score().status,'missing_evidence')
})
