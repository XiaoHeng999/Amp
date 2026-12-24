import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,appendFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {release} from './agent-release.mjs'
import {exportDataset} from './agent-dataset.mjs'
import {save} from './recovery-suite.mjs'

test('release checks candidates, JSONL and aggregate counts against recorded episodes',t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-pin-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const score={status:'passed',turns:1}
  const row={id:'scene',domain:'blender',split:'dev',passed:true,score}
  const counts={total:1,passed:1,delivered:1,refused:0,answered:0,turns:1}
  const run={overall:counts,byDomain:{blender:counts},bySplit:{dev:counts},rows:[row],mode:'full',policy:'fixture'}
  const file=join(root,'scene','candidate','source.blend')
  mkdirSync(join(root,'scene','candidate'),{recursive:true})
  writeFileSync(file,'original')
  save(join(root,'summary.json'),run)
  save(join(root,'scene','episode.json'),{score,initial:{instruction:'test'},history:[
    {turn:1,request:{op:'call',name:'publish_candidate'},response:{ok:true,done:true}}]})
  const jsonl=join(root,'episodes.jsonl')
  save(join(root,'manifest.json'),{...exportDataset(root,jsonl),mode:run.mode,policy:run.policy,
    version:'amp.agent.episode.v1',partitions:['dev']})
  const check=()=>release(root,'1.0.0')
  assert.deepEqual(check(),check())
  assert.throws(()=>release(root,'latest'),/INVALID_VERSION/)
  writeFileSync(file,'modified')
  assert.throws(check,/EPISODE_OR_ARTIFACT_CHANGED/)
  writeFileSync(file,'original')
  writeFileSync(join(root,'summary.json'),JSON.stringify({...run,bySplit:{}}))
  assert.throws(check,/SPLITS_CHANGED/)
  appendFileSync(jsonl,' ')
  assert.throws(check,/DATASET_CHANGED/)
})
