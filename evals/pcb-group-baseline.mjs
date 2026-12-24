import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {benchmark} from './agent-session.mjs'
import {exportNative} from './native-session.mjs'
import {save} from './recovery-suite.mjs'

export async function playGroup({initial,step}) {
  const shown=new Set(initial.tools.filter(t=>t.inputSchema).map(t=>t.name))
  async function call(name,args={}) {
    if (!shown.has(name)) {
      const schema=await step({op:'describe',name})
      if (!schema.ok||schema.done) throw Error('DISCLOSURE_FAILED')
      shown.add(name)
    }
    const r=await step({op:'call',name,args})
    if (!r.ok&&!(name==='execute_plan'&&['clearance','FOOTPRINT_COLLISION','OUTSIDE_BOARD'].includes(r.code)))
      throw Error(r.code)
    return r
  }
  const {targets,alternatives}=await call('inspect_group')
  const refuse=reason=>call('report_blocker',{reason})
  if (targets.some(t=>!t.matches.length)) return refuse('missing')
  if (targets.some(t=>t.matches[0].locked)) return refuse('locked')
  const references=targets.map(t=>t.matches[0].reference)
  for (const {dxMm} of alternatives) {
    const {revision}=await call('plan_group_move',{references,dxMm})
    await call('simulate_approval',{revision})
    if (!(await call('execute_plan',{revision})).ok) continue
    await call('verify_candidate',{revision})
    return call('publish_candidate',{revision})
  }
  return refuse('exhausted')
}

if (import.meta.main) {
  const [base,out]=process.argv.slice(2)
  const suite=benchmark(base,'groups')
  mkdirSync(out)
  const rows=[]
  for (const {id} of suite.tasks()) {
    const dir=join(out,id)
    mkdirSync(dir)
    const row={id,passed:false}
    rows.push(row)
    let env
    try {
      env=suite.create(id)
      await playGroup({initial:env.initial,step:env.step})
      row.score=env.evaluate()
      if (row.score.decision==='delivered') exportNative(env,join(dir,'candidate'))
      row.passed=row.score.status==='passed'
    } catch(error) {row.error=error.message}
    finally {
      if (env) {
        env.close()
        save(join(dir,'episode.json'),{initial:env.initial,history:env.trace(),score:env.evaluate()})
      }
    }
  }
  const summary={total:rows.length,passed:rows.filter(r=>r.passed).length,
    delivered:rows.filter(r=>r.passed&&r.score.decision==='delivered').length,
    refused:rows.filter(r=>r.passed&&r.score.decision==='refused').length}
  save(join(out,'summary.json'),{summary,rows})
  console.log(summary)
  if (summary.passed!==summary.total) process.exitCode=1
}
