import {test} from 'node:test'
import assert from 'node:assert/strict'
import {environment} from './agent-environment.mjs'

test('reset clears state, disclosures, budgets and private trace',()=>{
  const env=environment('search_live','find',()=>{
    let n=0
    return {call:()=>({ok:true,n:++n})}
  },{limit:3})
  const q={op:'call',name:'find_latest',args:{subject:'P',field:'module'}}
  assert.equal(env.step(q).code,'SCHEMA_REQUIRED')
  env.describeTool(q.name)
  assert.equal(env.step(q).n,1)
  q.args.subject='changed'
  assert.equal(env.trace()[2].request.args.subject,'P')
  assert.equal(env.evaluate().status,'budget_exhausted')
  env.reset()
  assert.deepEqual(env.trace(),[])
  assert.equal(env.step(q).code,'SCHEMA_REQUIRED')
  env.describeTool(q.name)
  assert.equal(env.step(q).n,1)
})
test('driver errors are terminal and do not leak local paths',()=>{
  const env=environment('search_live','find',()=>({call(){throw Error('/private')}}),{mode:'full'})
  assert.deepEqual(env.step({op:'call',name:'find_latest',args:{subject:'P',field:'module'}}),
    {ok:false,code:'EXECUTION_ERROR',done:true})
  assert.equal(env.evaluate().status,'execution_error')
})
