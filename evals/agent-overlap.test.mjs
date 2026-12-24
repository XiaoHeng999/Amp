import {test} from 'node:test'
import assert from 'node:assert/strict'
import {auditOverlap,quarantine} from './agent-overlap.mjs'

const items=new Map(['a','b','c'].map((id,i)=>[id,{split:['dev','test','confirm'][i],
  primary:id,domain:'search',goal:i<2?'same':'different',instruction:id}]))
const rows=[...items].flatMap(([id,{domain,split,instruction}])=>
  ['direct','retry'].map(policy=>({id,domain,split,initial:{instruction},policy})))

test('keep separate policies, remove exact repeats and quarantine complete task groups',()=>{
  const {report}=auditOverlap([...rows,rows[0]],items,true)
  assert.equal(report.retained,6)
  assert.equal(report.removed.length,1)
  assert.equal(report.passed,false)
  assert.equal(report.near.length,1)
  const cleaned=quarantine(rows,items)
  assert.equal(cleaned.report.passed,true)
  assert.deepEqual(cleaned.unique.map(r=>r.id),['c','c'])
  assert.equal(cleaned.report.recheck.near.length,0)
  assert.equal(quarantine(rows.slice(0,4),items).report.passed,false)
})
test('source leakage and incorrect group labels always block export',()=>{
  const copied=new Map(items)
  copied.set('b',{...items.get('b'),primary:'a'})
  assert.equal(auditOverlap(rows,copied).report.leaked.length,1)
  assert.equal(quarantine(rows,copied).report.passed,false)
  assert.equal(auditOverlap([{...rows[0],split:'test'}],items).report.passed,false)
})
