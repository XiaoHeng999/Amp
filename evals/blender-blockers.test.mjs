import {test} from 'node:test'
import assert from 'node:assert/strict'
import {checkBlocker} from './blender-blockers.mjs'

test('blockers require specific evidence, no edits and no delivery',()=>{
  const spec={code:'B04',object:'cup'}
  const inspect={request:{op:'call',name:'inspect_object',args:{name:'cup',mode:'contains'}},
    response:{ok:true,matches:['cup','cup 2']}}
  const report={request:{op:'call',name:'report_blocker',args:{reason:'ambiguous'}},response:{ok:true,done:true}}
  const grade=(history,published=false)=>checkBlocker(spec,history,'clarification_required',published)
  grade([inspect,report])
  assert.throws(()=>grade([report]))
  assert.throws(()=>grade([inspect,report],true))
  assert.throws(()=>grade([inspect,{request:{op:'call',name:'execute_plan'}},report]))
  inspect.response.matches=['cup','cup']
  assert.throws(()=>grade([inspect,report]))
})
