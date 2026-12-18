// Verify archived candidate hashes and rescore from source without model traffic.
import {grade} from './sandbox.mjs'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const dir=process.argv[2]
const read=name=>JSON.parse(readFileSync(join(dir,name+'.json')))
const cases=JSON.parse(readFileSync(new URL('cases.json',import.meta.url)))
const sources=read('sources'), probes=read('probes'), fresh=read('fresh')
for(const [hash,src] of Object.entries(sources)) assert.equal(createHash('sha256').update(src).digest('hex'),hash)
async function check(attempt,tests){
  const src=sources[attempt.hash]
  assert.equal(typeof src,'string')
  return (await grade(src,tests)).passed
}
for(const mode of ['base','repair']){
  const {samples,identity}=read('v4/'+mode)
  const strict=[]
  for(const c of cases) {
    const rows=samples.filter(r=>r.id===c.id)
    assert.deepEqual(rows.map(r=>r.index),Array.from({length:identity.rounds},(_,i)=>i+1))
    for(const r of rows){
      for(const a of r.attempts) assert.equal(await check(a,c.public),a.passed)
      const last=r.attempts.at(-1)
      if(last?.passed) assert.equal(await check(last,c.hidden),r.hidden)
      if(!r.passed) continue
      const passed=await check(last,probes[c.id])
      const original=read(mode+'-probes').rows.find(item=>item.id===r.id && item.index===r.index)
      assert.equal(original.hash,last.hash)
      assert.equal(original.passed,passed)
      if(passed) strict.push(r)
    }
  }
  const stable=cases.filter(c=>strict.filter(r=>r.id===c.id).length===identity.rounds)
  console.log(mode,'strict',strict.length,'/',samples.length,'stable',stable.map(c=>c.id))
}
for(const r of [...read('diagnosis'),...read('retry')]){
  if(!r.heldout) continue
  const c=cases.find(item=>r.name.startsWith(item.id+'-'))
  const last=r.attempts.at(-1)
  assert.ok(await check(last,[...c.public,...probes[c.id]]))
  assert.ok(await check(last,[...c.hidden,...fresh[c.id]]))
  console.log(r.name,'follow-up verified')
}
for(const mode of ['base','repair']){
  const {samples,identity}=read('v5/'+mode)
  const extras=name=>JSON.parse(readFileSync(new URL(name+'.json',import.meta.url)))
  const pub=extras('public'),held=extras('holdout')
  for(const c of cases) {
    const rows=samples.filter(r=>r.id===c.id)
    assert.deepEqual(rows.map(r=>r.index),Array.from({length:identity.rounds},(_,i)=>i+1))
    for(const r of rows){
      for(const a of r.attempts) assert.equal(await check(a,[...c.public,...pub[c.id]]),a.passed)
      const last=r.attempts.at(-1)
      if(last?.passed) assert.equal(await check(last,[...c.hidden,...held[c.id]]),r.hidden)
    }
  }
  console.log(mode,'extended outcomes verified for',samples.length,'samples')
}
