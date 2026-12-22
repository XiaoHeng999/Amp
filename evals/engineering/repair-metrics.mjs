// Summarize recorded vectors without rerunning candidates or loading hidden tests.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

const dir=process.argv[2]
if(!dir) throw Error('Usage: repair-metrics.mjs EVIDENCE_DIR')
const load=name=>JSON.parse(readFileSync(join(dir,name+'.json'),'utf8'))
function summarize(report) {
  const totals={completed:0,retries:0,unmeasured:0,previouslyPassing:0,fixed:0,broken:0}
  for(const sample of report.samples){
    totals.completed+=Number(sample.passed)
    let before
    for(const [i,attempt] of sample.attempts.entries()){
      const after=attempt.outcomes
      if(i) totals.retries++
      if(!after){
        if(i) totals.unmeasured++
        continue
      }
      assert.ok(after.length && after.every(x=>typeof x==='boolean'))
      assert.equal(after.filter(Boolean).length,attempt.matched)
      assert.equal(after.every(Boolean),attempt.passed)
      if(before){
        assert.equal(before.length,after.length)
        totals.previouslyPassing+=before.filter(Boolean).length
        totals.fixed+=after.filter((ok,j)=>ok&&!before[j]).length
        totals.broken+=after.filter((ok,j)=>!ok&&before[j]).length
      } else if(i) totals.unmeasured++
      before=after
    }
  }
  return totals
}
const base=load('base'), candidate=load('candidate')
assert.deepEqual(base.identity,candidate.identity)
const paired=load('paired-live')
assert.equal(paired.mode,'--live')
assert.ok(paired.evidence && paired.rows.length)
function summarizePairs(side){
  const result={completed:0,unmeasured:0,fixed:0,broken:0,tokens:0}
  for(const row of paired.rows){
    assert.equal(row.original.control,row.candidate.control)
    const {passed,changes,tokens}=row[side]
    result.completed+=Number(passed)
    result.tokens+=tokens
    if(!row.original.changes || !row.candidate.changes) result.unmeasured++
    else {
      result.fixed+=changes.fixed
      result.broken+=changes.broken
    }
  }
  return result
}
console.log(JSON.stringify({engineering:{base:summarize(base),candidate:summarize(candidate)},
  paired:{count:paired.rows.length,original:summarizePairs('original'),candidate:summarizePairs('candidate')}},null,2))
