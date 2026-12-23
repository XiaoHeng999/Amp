import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {audit} from './recovery-audit.mjs'
import {code} from './code-recovery.mjs'
import {search} from './search-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'

test('offline checks detect wrong answers, deleted attempts, stale tasks and unexpected output',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-replay-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const root=join(dir,'run')
  await runSuite([code,search],root,42,1)
  assert.equal(audit(root).passed,12)
  const patch=(name,fn)=>{
    const file=join(root,name)
    const obj=JSON.parse(readFileSync(file,'utf8'))
    fn(obj)
    writeFileSync(file,JSON.stringify(obj))
  }
  patch('search-42/repair/answer.json',a=>a.citations.reverse())
  patch('code-42/transient/trace.json',t=>t.calls.shift())
  patch('code-42/repair/task.json',t=>t.instruction='substitute')
  writeFileSync(join(root,'search-42/exhausted/answer.json'),'{}')
  rmSync(join(root,'code-42/write_timeout'),{recursive:true})
  const bad=audit(root)
  assert.equal(bad.total,12)
  assert.equal(bad.passed,7)
  assert.equal(bad.rows.find(r=>r.domain==='code'&&r.scenario==='transient').status,'invalid_fault')
  rmSync(join(root,'search-42/control/task.json'))
  assert.ok(audit(root).rows.filter(r=>r.domain==='search').every(r=>r.status!=='passed'))
})
