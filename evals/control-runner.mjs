import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {verifyRelease} from './control-release.mjs'
import assert from 'node:assert/strict'
import {loadControls,gapVersion,resumeGap} from './gap-session.mjs'
import {writeBatch} from './model-pairs.mjs'
import {openChain} from './search-chain-session.mjs'
import {resumeCode} from './code-control-session.mjs'
import {openControl} from './native-control-session.mjs'
import {playModel} from './model-policy.mjs'
import {serve} from './agent-environment.mjs'

export async function resumeTask(task,{base,scenes}) {
  if (task.version===gapVersion) return resumeGap(task,{base,scenes})
  const {domain,failedTurn,origin,trials}=task
  const raw={...task,...origin.params,key:origin.key}
  let env
  try {
    if (domain==='search') {
      env=openChain(raw,'full')
      for (const {request} of trials[1].history.slice(0,failedTurn)) await env.step(request)
    } else if (domain==='code') env=resumeCode(base,raw)
    else env=await openControl(domain==='pcb'?base:scenes,raw)
    const history=env.trace()
    assert.deepEqual(history,trials[2].history.slice(0,failedTurn),'PREFIX_CHANGED')
    const {instruction,tools,limit}=env.initial
    assert.deepEqual({instruction,tools,limit},task.initial,'INITIAL_CHANGED')
    assert.equal(env.score().status,'running')
    return {...env,initial:{instruction,tools,limit,history,remaining:limit-history.length}}
  } catch(error) {env?.close();throw error}
}

const schema='amp.control.run.v1'
export async function evaluate(task,roots,policy) {
  const {key,id,domain,split,failedTurn,trials}=task
  const row={version:schema,key,id,domain,split,failedTurn,passed:false,history:[]}
  let env,stage='setup'
  try {
    env=await resumeTask(task,roots)
    stage='policy'
    if (policy==='reference'||policy==='negative') {
      const branch=trials[policy==='reference'?2:1]
      for (const {request,response} of branch.history.slice(failedTurn))
        assert.deepEqual(await env.step(request),response,'REPLAY_CHANGED')
      env.close()
      assert.deepEqual(env.score(),branch.score,'SCORE_CHANGED')
    } else if (policy==='stdin') await serve(env)
    else if (typeof policy?.complete==='function') {
      row.usage=[]
      try {
        const initial=env.handoff(policy.mode??'full')
        await playModel({initial,step:env.step},policy.complete,row.usage,policy)
      } catch(e) {
        if (!/^MODEL_(NO_TOOL_CALL|REJECTED_LOOP|TURN_LIMIT|TIMEOUT|NETWORK_ERROR|INVALID_JSON|INVALID_RESPONSE|INVALID_CALL|TRUNCATED|HTTP_\d{3})$/.test(e.message)) throw e
        row.stop=e.message
        if (!['MODEL_NO_TOOL_CALL','MODEL_REJECTED_LOOP','MODEL_TURN_LIMIT'].includes(row.stop))
          row.error={stage:'inference',code:row.stop}
      }
    }
    else await policy({initial:structuredClone(env.initial),step:env.step})
  } catch(error) {
    row.error={stage,code:error.code??error.name}
  } finally {
    if (env) {
      env.close()
      row.history=env.trace()
      row.score=env.score()
      row.newTurns=row.history.length-failedTurn
      row.passed=!row.error&&row.score.status==='passed'
    }
  }
  return row
}

export async function runControls(input,roots,out,policy,selector='all',pin) {
  if (existsSync(out)) throw Error('OUTPUT_EXISTS')
  const model=typeof policy?.complete==='function'
  if (!model&&typeof policy!=='function'&&!['reference','negative','stdin'].includes(policy)) throw Error('INVALID_POLICY')
  let release
  if (pin||existsSync(join(input,'manifest.json'))) {
    if (!pin) throw Error('RELEASE_PIN_REQUIRED')
    const {tag}=verifyRelease(input,pin)
    release={tag,pin}
  }
  const {tasks,dataset}=loadControls(input)
  const selected=tasks.filter(t=>[t.id,t.domain,t.split,'all'].includes(selector))
  if (!selected.length||policy==='stdin'&&selected.length!==1) throw Error('INVALID_SELECTION')
  const rows=[]
  for (const task of selected) rows.push(await evaluate(task,roots,policy))
  const stats=items=>({total:items.length,passed:items.filter(r=>r.passed).length,errors:items.filter(r=>r.error).length})
  const domains=Object.fromEntries([...Map.groupBy(rows,r=>r.domain)].map(([d,g])=>[d,stats(g)]))
  const inference=model?{name:policy.name,model:policy.model,toolChoice:policy.toolChoice,
    stopRejectedLoops:policy.stopRejectedLoops,mode:policy.mode??'full',disclosure:policy.disclosure??'catalog',maxTokens:policy.maxTokens}:undefined
  return writeBatch(out,'episodes',schema,rows,{dataset,inference,policy:model?policy.name:typeof policy==='function'?'custom':policy,
    selector,release,domains,...stats(rows)})
}

if (import.meta.main) {
  const [input,base,scenes,out,policy,selector,pin]=process.argv.slice(2)
  if (!['reference','negative','stdin'].includes(policy)) throw Error('INVALID_POLICY')
  const summary=await runControls(input,{base,scenes},out,policy,selector,pin)
  if (policy!=='stdin') console.log(summary)
  if (summary.errors||summary.passed!==(policy==='negative'?0:summary.total)) process.exitCode=1
}
