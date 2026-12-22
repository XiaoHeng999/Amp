// Replay only recorded attempts against public examples. Never expose hidden cases.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {grade} from './sandbox.mjs'

const [root,out]=process.argv.slice(2)
if(!root || !out) throw Error('Usage: retry-audit.mjs REPORT_DIR NEW_OUTPUT')
const load=path=>JSON.parse(readFileSync(path))
const report=load(join(root,'report.json'))
const cases=load(new URL('cases.json',import.meta.url))
const extra=load(new URL('public.json',import.meta.url))
const rows=[]
for(const sample of report.samples) {
  const {id,index,attempts,reason}=sample
  if(!['queue','packing','ledger'].includes(id) || !Number.isInteger(index) || attempts[0]?.passed) continue
  const tests=cases.find(c=>c.id===id).public.concat(extra[id])
  const runs=[]
  for(const [i,attempt] of attempts.entries()){
    const source=readFileSync(join(root,id+'-'+index,'proposal-'+(i+1)+'.py'),'utf8')
    assert.equal(createHash('sha256').update(source).digest('hex'),attempt.hash)
    const verdict=await grade(source,tests)
    assert.equal(verdict.passed,attempt.passed)
    assert.equal(verdict.matched,attempt.matched)
    const outcomes=[]
    for (const example of tests) outcomes.push((await grade(source,[example])).passed)
    runs.push({bytes:Buffer.byteLength(source),matched:verdict.matched,diagnostic:verdict.diagnostic,outcomes})
  }
  const [a,b]=runs
  const changes=b?{fixed:b.outcomes.filter((v,i)=>v&&!a.outcomes[i]).length,
    broken:b.outcomes.filter((v,i)=>!v&&a.outcomes[i]).length}:null
  rows.push({id,index,reason,total:tests.length,runs,changes})
  console.log(id,index,reason,changes)
}
writeFileSync(out,JSON.stringify(rows,null,2)+'\n',{flag:'wx'})
