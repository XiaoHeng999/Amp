// Offline diagnostic for the two archived 17.05 failures. Never execute candidates outside grade().
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { openDatabase } from '../../host/dist/src/storage/database.js'
import { createTask, getEvents } from '../../host/dist/src/tasks/task-service.js'
import { startRun } from '../../host/dist/src/tasks/resume-service.js'
import { runPi } from '../../host/dist/src/pi-runner.js'
import { grade } from './sandbox.mjs'

import { createAssistantMessageEventStream } from '../../host/node_modules/@earendil-works/pi-ai/dist/index.js'
const evidence = process.argv[2]
const file = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const hash = data => createHash('sha256').update(data).digest('hex')
const sample = JSON.parse(readFileSync(join(evidence, 'candidate.json'))).samples.find(s => s.id === 'resume' && s.index === 3)
const fixture = JSON.parse(file('cases.json')).find(c => c.id === 'resume')
const tests = [...fixture.public, ...JSON.parse(file('public.json')).resume]
const goal = file('live.mjs').match(/^const goal='([^']+)'/m)[1]
const sources = [1,2].map(n => readFileSync(join(evidence, 'resume-'+n+'.txt'), 'utf8'))
assert.deepEqual(sources.map(hash), sample.attempts.map(a=>a.hash))
const dir = mkdtempSync(join(tmpdir(),'amp-replay-resume-'))
const db = openDatabase(dir)
try {
  writeFileSync(join(dir,'spec.txt'), fixture.spec)
  const {taskId} = createTask(db,dir,'replay',goal)
  const {runId} = startRun(db,dir,taskId,'model')
  const requests = [], checks = []
  function streamFn(model, context) {
    const turn = requests.length
    requests.push(hash(JSON.stringify(context.messages.map(({role, content, toolsAdded, toolsRemoved}) =>
      ({role, content, toolsAdded, toolsRemoved})))))
    const tool = turn === 0 ? {name:'read_file', arguments:{path:'spec.txt'}}
      : {name:'propose_file', arguments:{path:'solution.py',content:sources[turn-1]}}
    const usage = {input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}
    const message = {role:'assistant',api:model.api,provider:model.provider,model:model.id,usage,stopReason:'toolUse',
      timestamp:Date.now(),content:[{type:'toolCall',id:'call-'+turn,...tool}]}
    const stream = createAssistantMessageEventStream()
    stream.push({type:'start',partial:{...message,content:[]}})
    stream.push({type:'done',reason:'toolUse',message})
    return stream
  }
  process.env.DEEPSEEK_API_KEY = 'offline'
  const result = await runPi(db,dir,taskId,runId,'owner',
    {provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:6},streamFn,undefined,{
      inputs:['spec.txt'],target:'solution.py',maxAttempts:2,
      async check(source,signal) {
        const verdict = await grade(source,tests,signal)
        checks.push(verdict)
        return verdict
      },
    })
  assert.deepEqual(checks,sample.attempts.map(({hash,...rest})=>rest))
  assert.equal(result.reason,sample.reason)
  const blocked = getEvents(db,dir,taskId,0).filter(e=>e.kind==='tool.blocked').length
  const corrected = sources[1].replace('data = json.loads(x, parse_constant=_reject)', 'data = x')
  assert.notEqual(corrected,sources[1])
  const diagnostic = await grade(corrected,tests)
  console.log(JSON.stringify({requests, matched:checks.map(c=>c.matched), publicTests:tests.length,
    blocked, reason:result.reason, diagnosticMatched:diagnostic.matched},null,2))
} finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
