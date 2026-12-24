// Re-execute recorded requests against clean generated projects, never import saved candidate files.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFileSync,readdirSync} from 'node:fs'
import {benchmark} from './agent-session.mjs'
import {splits} from './agent-prompts.mjs'
import {save} from './recovery-suite.mjs'

export function replayEpisode(env,dir,policy) {
  const {initial,history}=JSON.parse(readFileSync(join(dir,'episode.json'),'utf8'))
  assert.deepEqual(initial,env.initial,'INITIAL_CHANGED')
  assert.ok(Array.isArray(history)&&history.length<=initial.limit,'INVALID_HISTORY')
  const tests=[]
  for (const [i,{turn,request,response}] of history.entries()) {
    assert.equal(turn,i+1,'TURN_MISMATCH')
    const actual=env.step(request)
    assert.deepEqual(actual,response,'OBSERVATION_MISMATCH')
    if (request.op==='call'&&request.name==='run_tests') tests.push(actual.passed)
    if (actual.done) assert.equal(turn,history.length,'EARLY_EXIT')
  }
  assert.equal(env.evaluate().status,'passed','UNFINISHED')
  assert.deepEqual(tests,policy==='repair'?[false,false,true]:[false,true],'WRONG_TEST_PATH')
  const files=env.artifact()
  const candidate=join(dir,'candidate')
  assert.deepEqual(readdirSync(candidate).sort(),Object.keys(files).sort(),'FILE_SET_CHANGED')
  for (const [name,text] of Object.entries(files)) {
    assert.equal(readFileSync(join(candidate,name),'utf8'),text,'ARTIFACT_CHANGED')
  }
}

export function audit(base,root) {
  const rows=[]
  for (const split of splits) {
    const suite=benchmark(base,split)
    const tasks=suite.tasks().filter(t=>t.domain==='code')
    if (!tasks.length) throw Error('NO_CODE_TASKS')
    for (const {id} of tasks) for (const mode of ['full','progressive']) for (const policy of ['direct','repair']) {
      const row={id,mode,policy,split,status:'passed'}
      try {
        replayEpisode(suite.create(id,{mode}),join(root,id+'-'+mode+'-'+policy),policy)
      } catch(error) {
        row.status='failed'
        row.error=error.message.slice(0,180)
      }
      rows.push(row)
    }
  }
  return {total:rows.length,passed:rows.filter(r=>r.status==='passed').length,rows}
}

if (import.meta.main) {
  const [base,root,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: code-replay.mjs SPLIT_ROOT EPISODES NEW_REPORT')
  const report=audit(base,root)
  save(out,report)
  console.log({total:report.total,passed:report.passed})
  if (report.total!==report.passed) process.exitCode=1
}
