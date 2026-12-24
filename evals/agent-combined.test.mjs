import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync,readFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {save} from './recovery-suite.mjs'
import {generateBoard} from './pcb-layout.mjs'
import {constrainedCases} from './pcb-constraints.mjs'
import {runInteractive} from './interactive-benchmark.mjs'
import {exportDataset} from './agent-dataset.mjs'
import {render} from './episode-report.mjs'

test('refusals and setup failures remain distinct in combined reports and JSONL',async t=>{
  const base=mkdtempSync(join(tmpdir(),'amp-combined-report-'))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const root=join(base,'42'),out=join(base,'run')
  mkdirSync(root)
  const {task}=constrainedCases(generateBoard(join(root,'input'),42))[2]
  mkdirSync(join(root,task.id))
  save(join(root,task.id,'task.json'),task)
  save(join(base,'summary.json'),{rows:[{id:task.id},{id:'group-42-4'}]})
  const report=await runInteractive(base,out,{partitions:['groups']})
  assert.equal(report.bySplit.groups.refused,1)
  assert.equal(report.byDomain.pcb.delivered,0)
  assert.equal(report.overall.total,2)
  assert.equal(report.overall.passed,1)
  assert.equal(existsSync(join(out,task.id,'candidate')),false)
  assert.match(render(out),/正确拒绝/)
  const file=join(out,'episodes.jsonl')
  assert.equal(exportDataset(out,file).rows,2)
  assert.deepEqual(readFileSync(file,'utf8').trim().split('\n').map(s=>JSON.parse(s).decision),['refused','failed'])
  assert.throws(()=>exportDataset(out,file),/EEXIST/)
})
