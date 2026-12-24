import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {checkBuild} from './agent-build-check.mjs'
import {save} from './recovery-suite.mjs'
import {digest} from './read-dataset.mjs'

test('incomplete builds and modified merged datasets fail before reading per-run files',t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-check-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  assert.throws(()=>checkBuild(root),/manifest.json/)
  save(join(root,'manifest.json'),{schema:'amp.agent.build.v1',sha256:digest('original')})
  writeFileSync(join(root,'episodes.jsonl'),'modified')
  assert.throws(()=>checkBuild(root),/MERGED_DATA_CHANGED/)
})
