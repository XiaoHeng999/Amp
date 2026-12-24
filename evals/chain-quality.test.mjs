import {test} from 'node:test'
import assert from 'node:assert/strict'
import {screen} from './chain-quality.mjs'
import {challenge} from './search-chain.mjs'

const group=seed=>[2,3].flatMap(hop=>[false,true].map(trap=>challenge(seed,hop,trap)))
test('deduplicate public tasks independently of control order and isolate seeds',()=>{
  const rows=Array.from({length:9},(_,i)=>group(i)).flat()
  const {kept,duplicates}=screen(rows)
  assert.equal(duplicates.length,9)
  assert.deepEqual(screen(rows.reverse()).kept,kept)
  for (const split of ['dev','test','confirm']) {
    const items=kept.filter(i=>i.split===split)
    assert.equal(items.length,9)
    assert.equal(new Set(items.map(i=>i.row.task.answer.state)).size,3)
  }
  for (const items of Map.groupBy(kept,i=>i.row.seed).values())
    assert.equal(new Set(items.map(i=>i.split)).size,1)
})
test('reject missing controls and altered scores',()=>{
  const rows=group(0)
  assert.throws(()=>screen(rows.slice(1)),/INCOMPLETE/)
  rows[0].trials[0].score.turns++
  assert.throws(()=>screen(rows),/REPLAY/)
})
