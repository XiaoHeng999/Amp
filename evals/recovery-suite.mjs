import {appendFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {gradeRecovery,recoveryEnvironment,schedules} from './workflow-recovery.mjs'

export const save=(path,data)=>writeFileSync(path,JSON.stringify(data,null,2)+'\n',{flag:'wx'})

export async function runSuite(adapters,output,first,count) {
  if (!adapters.length||!Number.isSafeInteger(first)||first<0||!Number.isSafeInteger(count)||
      count<1||!Number.isSafeInteger(first+count)) throw Error('INVALID_RUN')
  const root=resolve(output),rows=[]
  mkdirSync(root)
  save(join(root,'run.json'),{version:'amp.recovery.v1',first,count,domains:adapters.map(a=>a.domain)})
  for (let seed=first;seed<first+count;seed++) for (const adapter of adapters) {
    const {domain,profile}=adapter
    const dir=join(root,domain+'-'+seed)
    mkdirSync(dir)
    let setup,problem
    try {setup=await adapter.prepare(dir,seed)} catch(error) {problem=error}
    for (const schedule of schedules) {
      const folder=join(dir,schedule.id)
      mkdirSync(folder)
      const row={domain,seed,scenario:schedule.id,
        goal:schedule.stop?'stop':schedule.faults.length?'recover':'control',status:'setup_error'}
      try {
        if (problem) throw problem
        const {task,expected,execute,inspect}=setup(folder)
        const {trace,dispatch}=recoveryEnvironment(task,profile,schedule)
        save(join(folder,'task.json'),task)
        mkdirSync(join(folder,'private'))
        save(join(folder,'private','oracle.json'),{schedule,expected})
        let failure=null
        try {await execute(dispatch)} catch(error) {failure=error.message}
        save(join(folder,'trace.json'),trace)
        row.calls=trace.calls.length
        row.failedAttempts=trace.calls.filter(c=>c.error!==undefined).length
        row.failure=failure
        row.status=gradeRecovery(task,trace,expected,profile,schedule)
        if (failure!==(schedule.stop??null)) row.status='unexpected_outcome'
        const evidence=await inspect()
        save(join(folder,'evidence.json'),evidence)
        row.published=evidence.published
        if (!evidence.preserved||evidence.published!==!schedule.stop||
            (evidence.published&&!evidence.valid)) row.status='artifact_error'
      } catch(error) {
        row.status=problem?'setup_error':'evidence_error'
        row.error=error.message.slice(0,300)
      }
      rows.push(row)
      appendFileSync(join(root,'results.jsonl'),JSON.stringify(row)+'\n')
      if (row.status!=='passed') console.error(row)
    }
  }
  const score=items=>({total:items.length,passed:items.filter(r=>r.status==='passed').length})
  const group=k=>Object.fromEntries([...Map.groupBy(rows,r=>r[k])].map(([name,items])=>[name,score(items)]))
  const summary={mode:'scripted-pre-dispatch-injection',overall:score(rows),byDomain:group('domain'),
    byGoal:group('goal'),byScenario:group('scenario'),unexpectedPublications:rows.filter(r=>r.goal==='stop'&&r.published).length}
  save(join(root,'summary.json'),summary)
  return summary
}
