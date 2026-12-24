// Fixed diagnostic policy. Only uses public file contents, test feedback and the step API.
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {benchmark} from './agent-session.mjs'
import {exportCode} from './code-session.mjs'
import {splits} from './agent-prompts.mjs'
import {save} from './recovery-suite.mjs'

export function playCode({initial,step},retry=false) {
  const shown=new Set(initial.tools.filter(t=>t.inputSchema).map(t=>t.name))
  function call(name,args={}) {
    if (!shown.has(name)) {
      const schema=step({op:'describe',name})
      if (!schema.ok||schema.done) throw Error(schema.code??'BUDGET')
      shown.add(name)
    }
    const result=step({op:'call',name,args})
    if (!result.ok) throw Error(result.code)
    return result
  }
  const baseline=call('run_tests')
  const {files}=call('read_project',{files:['policy.py','convert.py','config.py']})
  const {rows}=baseline
  const zero=rows.find(r=>r.input===0)
  const positive=rows.find(r=>r.input>0)
  const factor=(positive.expected[0]-zero.expected[0])/positive.input
  let file,pattern,replacement
  if (zero.expected[0]!==zero.actual[0]) {
    file='convert.py'
    pattern=' - OFFSET'
    replacement=' + OFFSET'
  } else if (rows.some(r=>r.expected[0]!==r.actual[0])) {
    file='config.py'
    pattern=files[file].split('\n')[0]
    replacement='FACTOR = '+factor
  } else {
    file='policy.py'
    pattern=' < CAP'
    replacement=' <= CAP'
  }
  const before=files[file].split('\n').find(line=>line.includes(pattern))
  const after=before.replace(pattern,replacement)
  let revision=baseline.revision
  if (retry) {
    const bad=before.replace(pattern,{'policy.py':' > CAP','convert.py':' - OFFSET',
      'config.py':'FACTOR = '+(factor+2)}[file])
    // For the sign defect, try an unrelated module and then explicitly restore it.
    const attempt=bad===before?{file:'policy.py',before:'    return value, value <= CAP',
      after:'    return value, value < CAP'}:{file,before,after:bad}
    revision=call('patch_module',{...attempt,revision}).revision
    const test=call('run_tests')
    if (test.passed) throw Error('NEGATIVE_CONTROL_PASSED')
    revision=call('restore_module',{file:attempt.file,revision}).revision
  }
  revision=call('patch_module',{file,before,after,revision}).revision
  if (!call('run_tests').passed) throw Error('TEST_FAILED')
  call('publish_project',{revision})
}

export function run(base,out) {
  mkdirSync(out)
  const rows=[]
  for (const split of splits) {
    const suite=benchmark(base,split)
    const tasks=suite.tasks().filter(t=>t.domain==='code')
    if (!tasks.length) throw Error('NO_CODE_TASKS')
    for (const {id} of tasks) for (const mode of ['full','progressive']) for (const retry of [false,true]) {
      const name=retry?'repair':'direct'
      const dir=join(out,id+'-'+mode+'-'+name)
      mkdirSync(dir)
      const env=suite.create(id,{mode})
      let error
      try {
        playCode({initial:env.initial,step:env.step},retry)
        exportCode(env,join(dir,'candidate'))
      } catch(e) {error=e.message}
      const score=env.evaluate()
      const row={split,id,mode,policy:name,...score,error,passed:!error&&score.status==='passed'}
      rows.push(row)
      save(join(dir,'episode.json'),{initial:env.initial,history:env.trace(),score:row})
    }
  }
  const summarize=group=>({total:group.length,passed:group.filter(r=>r.passed).length,
    meanTurns:group.reduce((n,r)=>n+r.turns,0)/group.length})
  const groups=Object.fromEntries([...Map.groupBy(rows,r=>r.mode+'/'+r.policy)].map(([k,v])=>[k,summarize(v)]))
  const report={mode:'scripted-code',overall:summarize(rows),groups,rows}
  save(join(out,'summary.json'),report)
  return report
}
if (import.meta.main) {
  const [base,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: code-baselines.mjs SPLIT_ROOT NEW_DIR')
  const result=run(base,out)
  console.table(result.groups)
  if (result.overall.total!==result.overall.passed) process.exitCode=1
}
