// Archive format for the three-arm usage study. No model credentials are needed.
import {grade} from './sandbox.mjs'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const dir=process.argv[2]
const read=name=>JSON.parse(readFileSync(join(dir,name+'.json')))
const suite=name=>JSON.parse(readFileSync(new URL(name+'.json',import.meta.url)))
const sources=read('sources')
const pub=suite('public'),hidden=suite('holdout'),cases=suite('cases')
for(const [hash,src] of Object.entries(sources)) assert.equal(createHash('sha256').update(src).digest('hex'),hash)
let submitted=0,heldout=0
for(const mode of ['base','two','repair']){
  const report=read(mode)
  assert.deepEqual(report.identity,read('base').identity)
  for(const c of cases){
    const rows=report.samples.filter(r=>r.id===c.id)
    assert.deepEqual(rows.map(r=>r.index),Array.from({length:report.identity.rounds},(_,i)=>i+1))
    for(const r of rows){
      for(const a of r.attempts){
        assert.equal(typeof sources[a.hash],'string')
        const verdict=await grade(sources[a.hash],[...c.public,...pub[c.id]])
        assert.equal(verdict.passed,a.passed)
        assert.equal(verdict.matched,a.matched)
        submitted++
      }
      if(r.hidden!==null){
        const last=r.attempts.at(-1)
        assert.ok(last.passed)
        const verdict=await grade(sources[last.hash],[...c.hidden,...hidden[c.id]])
        assert.equal(verdict.passed,r.hidden)
        assert.equal(verdict.matched??null,r.hiddenMatched)
        heldout++
      }
    }
  }
}
console.log('Verified',submitted,'public grades and',heldout,'hidden grades')
