// Replay only code already scored as passing, after checking its receipt.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {grade} from './sandbox.mjs'

const [root,probes,out]=process.argv.slice(2)
const load=name=>JSON.parse(readFileSync(name))
const report=load(join(root,'report.json'))
const cases=load(probes)
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const rows=[]
for(const row of report.samples.filter(r=>r.passed)){
  assert.match(row.id,/^[a-z]+$/)
  assert.ok(Number.isInteger(row.index))
  const source=readFileSync(join(root,row.id+'-'+row.index,'proposal-'+row.attempts.length+'.py'),'utf8')
  const hash=digest(source)
  assert.equal(hash,row.attempts.at(-1).hash)
  const tests=cases[row.id]
  assert.equal(tests.length,50)
  const verdict=await grade(source,tests)
  rows.push({id:row.id,index:row.index,hash,tests:tests.length,...verdict})
}
const result={probes:digest(readFileSync(probes)),submitted:rows.length,passed:rows.filter(r=>r.passed).length,rows}
writeFileSync(out,JSON.stringify(result,null,2))
console.log('All probes passed for',result.passed,'/',rows.length,'previously accepted proposals')
if (!rows.length||result.passed!==rows.length) process.exitCode=1
