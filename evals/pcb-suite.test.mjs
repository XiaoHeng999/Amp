import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'

test('PCB suite counts bad input, rejects wrong expectations and continues with a fresh project', t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-suite-'))
  t.after(()=>rmSync(root,{force:true,recursive:true}))
  const input=join(root,'input')
  const out=join(root,'report')
  execFileSync(process.env.PYTHON??'python3',[fileURLToPath(new URL('../scripts/pcb/generate.py',import.meta.url)),input,'--count','3'])
  const read=path=>JSON.parse(readFileSync(path,'utf8'))
  const [bad,wrong]=read(join(input,'projects.json'))
  writeFileSync(join(input,bad,'project','demo.kicad_pro'),'changed')
  const key=join(input,wrong,'private','answers.json')
  const oracle=read(key)
  oracle.expected.coverage.drc='passed'
  writeFileSync(key,JSON.stringify(oracle))
  const run=spawnSync(process.execPath,[fileURLToPath(new URL('./pcb-suite.mjs',import.meta.url)),input,out],{timeout:30000})
  assert.equal(run.status,1)
  assert.deepEqual(read(join(out,'summary.json')).overall,{total:24,passed:15})
  const rows=readFileSync(join(out,'results.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line))
  assert.equal(rows.filter(row=>row.status==='project_error').length,8)
  assert.deepEqual(rows.filter(row=>row.status==='answer_mismatch').map(row=>row.family),['coverage'])
})
