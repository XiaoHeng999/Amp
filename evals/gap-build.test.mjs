import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {buildGaps} from './gap-build.mjs'
import {auditGaps} from './gap-audit.mjs'

test('no combined dataset or successful audit on missing evidence',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-gap-build-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const out=join(dir,'run')
  const report={version:'amp.gaps.v1',patterns:[]}
  await assert.rejects(buildGaps(report,null,null,out),/MISSING_GAP/)
  assert.equal(existsSync(join(out,'dataset')),false)
  assert.equal(existsSync(join(out,'audit.json')),false)
  await assert.rejects(buildGaps(report,null,null,out),/EEXIST/)
  await assert.rejects(auditGaps(report,null,[]),/EMPTY_INPUT/)
})
