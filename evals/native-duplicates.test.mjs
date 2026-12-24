import {test} from 'node:test'
import assert from 'node:assert/strict'
import {duplicates,fingerprint} from './native-duplicates.mjs'

test('canonical equality preserves sequence order',()=>{
  assert.equal(fingerprint({b:1,a:2}),fingerprint({a:2,b:1}))
  assert.notEqual(fingerprint([1,2]),fingerprint([2,1]))
})
test('retain structural matches and distinguish different parameters or geometry',()=>{
  function row(id,xMm=1,dxMm=2) {
    const inspect=(name,data)=>({request:{op:'call',name},response:{ok:true,...data}})
    return {id,domain:'pcb',split:'dev',provenance:{params:{dxMm}},direct:[
      inspect('inspect_board',{networks:['A'],references:['X']}),
      inspect('inspect_network',{name:'A',pads:[{id,number:1}]}),
      inspect('inspect_footprint',{matches:[{id,xMm}]})]}
  }
  const result=duplicates([row('a'),row('b'),row('a'),row('c',2),row('d',1,3)])
  assert.deepEqual(result.removed,[{line:3,kept:1,id:'a'}])
  assert.deepEqual(result.near.map(g=>g.ids),[['a','b']])
  assert.equal(result.unique.length,4)
})
