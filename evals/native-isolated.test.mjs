import {test} from 'node:test'
import assert from 'node:assert/strict'
import {allocation} from './native-isolated.mjs'

const catalog=['dev','test','confirm'].flatMap(split=>Array.from({length:7},(_,i)=>({
  split,entry:{id:split+i,domain:'pcb'}
})))
test('disjoint grids across splits, independent of catalog order',()=>{
  for (let count=1;count<=5;count++) {
    const seed=allocation(catalog,42,count)
    const reversed=allocation([...catalog].reverse(),42,count)
    const owners=new Map()
    for (const {entry,split} of catalog) {
      const start=seed(entry,split)
      assert.equal(start,reversed(entry,split))
      for (let i=0;i<count;i++) {
        const slot=(start+7*i)%16
        if (owners.has(slot)) assert.equal(owners.get(slot),split)
        owners.set(slot,split)
      }
    }
  }
  assert.throws(()=>allocation(catalog,0,6),/INVALID_ALLOCATION/)
})
