import {cycles} from './model-loops.mjs'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual as equal} from 'node:util'
import {inspectRun} from './agent-release.mjs'
import {save} from './recovery-suite.mjs'

export function diagnose(row) {
  const {id,domain,error,history,passed,score}=row
  let stop=score?.status??'setup_error'
  if (error==='MODEL_NO_TOOL_CALL') stop='no_tool_call'
  else if (error==='MODEL_REJECTED_LOOP') stop='rejected_loop'
  else if (/^MODEL_(HTTP_|NETWORK_ERROR|TIMEOUT)/.test(error)) stop='transport_error'
  else if (error?.startsWith('MODEL_')) stop='protocol_error'
  else if (error&&score) stop='runner_error'
  let repeated=0
  for (let i=1;i<history.length;i++) if (equal(history[i-1].request,history[i].request)) repeated++
  const loops=cycles(history)
  return {id,domain,passed,stop,turns:history.length,repeated,loops,
    loopTurns:loops.reduce((n,s)=>n+s.repeatedTurns,0),
    descriptions:history.filter(e=>e.request.op==='describe').length,
    rejected:history.filter(e=>!e.response.ok).length}
}

export function diagnostics(roots) {
  let reference
  const runs=[]
  for (const root of roots) {
    const results=JSON.parse(readFileSync(join(root,'comparison.json'),'utf8'))
    for (const {name,model,mode,toolChoice='auto',disclosure='catalog',stopRejectedLoops=false} of results) {
      if (!/^\w[\w-]*$/.test(name)||!['full','progressive'].includes(mode)) throw Error('INVALID_RUN')
      const {rows,manifest}=inspectRun(join(root,name+'-'+mode))
      if (manifest.policy!==name||manifest.mode!==mode) throw Error('CONFIG_MISMATCH')
      const inputs=rows.map(r=>[r.id,r.domain,r.split,r.provenance,r.initial?.instruction,r.initial?.limit,
        r.initial?.tools.map(t=>[t.name,t.description])])
      if (reference&&!equal(inputs,reference)) throw Error('TASK_MISMATCH')
      reference=inputs
      const cases=rows.map(diagnose)
      const sum=k=>cases.reduce((n,c)=>n+c[k],0)
      const stops=Object.fromEntries([...Map.groupBy(cases,c=>c.stop)].map(([k,g])=>[k,g.length]))
      runs.push({name,model,mode,toolChoice,disclosure,stopRejectedLoops,loopTurns:sum('loopTurns'),passed:cases.filter(c=>c.passed).length,total:cases.length,
        stops,turns:sum('turns'),repeated:sum('repeated'),descriptions:sum('descriptions'),rejected:sum('rejected'),cases})
    }
  }
  if (!runs.length) throw Error('EMPTY_COMPARISON')
  return runs
}

if (import.meta.main) {
  const [out,...roots]=process.argv.slice(2)
  const runs=diagnostics(roots)
  save(out,runs)
  console.log(runs.map(({cases,...summary})=>summary))
}
