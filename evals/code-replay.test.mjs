import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {repo} from './repo-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'
import {pack} from './recovery-dataset.mjs'
import {benchmark} from './agent-session.mjs'
import {exportCode} from './code-session.mjs'
import {playCode} from './code-baselines.mjs'
import {replayEpisode} from './code-replay.mjs'

test('replay catches tampered observations, artifacts and incorrect recovery claims',async t=>{
  const tmp=mkdtempSync(join(tmpdir(),'amp-replay-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const run=join(tmp,'run')
  await runSuite([repo],run,42,1)
  pack(run,join(tmp,'dev'))
  const suite=benchmark(tmp,'dev')
  const create=()=>suite.create('code-42')
  const env=create()
  playCode(env)
  const save=history=>writeFileSync(join(tmp,'episode.json'),JSON.stringify({initial:env.initial,history}))
  save(env.trace())
  exportCode(env,join(tmp,'candidate'))
  replayEpisode(create(),tmp,'direct')
  assert.throws(()=>replayEpisode(create(),tmp,'repair'),/WRONG_TEST_PATH/)
  const bad=env.trace()
  bad[0].response.ok=false
  save(bad)
  assert.throws(()=>replayEpisode(create(),tmp,'direct'),/OBSERVATION_MISMATCH/)
  save(env.trace())
  writeFileSync(join(tmp,'candidate/config.py'),'changed')
  assert.throws(()=>replayEpisode(create(),tmp,'direct'),/ARTIFACT_CHANGED/)
})
