// Offline answer scoring. The evaluator owns the dataset and manifest.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {digest} from './read-dataset.mjs'

export const parseRows=text=>text.split('\n').filter(line=>line.trim()).map(line=>JSON.parse(line))
function index(rows) {
  const result=new Map()
  for (const row of rows) {
    if (!row.task_id||result.has(row.task_id)) throw Error('INVALID_OR_DUPLICATE_TASK')
    result.set(row.task_id,row)
  }
  return result
}

function accepts(task,answer,expected) {
  if (task.domain==='blender'&&task.family==='spatial') {
    return Array.isArray(expected)&&expected.length===3&&Array.isArray(answer)&&answer.length===3&&
      answer.every((x,i)=>Number.isFinite(x)&&Number.isFinite(expected[i])&&Math.abs(x-expected[i])<=1e-5)
  }
  return isDeepStrictEqual(answer,expected)
}

export function score(root,submissions) {
  const manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'))
  function load(file,hash) {
    const data=readFileSync(join(root,file),'utf8')
    if (digest(data)!==hash) throw Error('DATASET_CHANGED')
    const rows=index(parseRows(data))
    if (!rows.size||rows.size!==manifest.tasks) throw Error('INVALID_COUNT')
    return rows
  }
  if (manifest.version!=='amp.read.v2') throw Error('INVALID_VERSION')
  const tasks=load('public/tasks.jsonl',manifest.tasks_digest)
  const answers=load('private/answers.jsonl',manifest.answers_digest)
  const results=index(submissions)
  for (const id of results.keys()) if (!tasks.has(id)) throw Error('UNKNOWN_TASK')
  const rows=[],verified=new Set()
  for (const [id,task] of tasks) {
    const oracle=answers.get(id)
    const hash=digest(JSON.stringify(task))
    if (oracle?.task_digest!==hash||digest(JSON.stringify(task.files))!==task.source_digest) {
      throw Error('BINDING_MISMATCH')
    }
    if (!verified.has(task.source_digest)) {
      for (const [path,expected] of Object.entries(task.files)) {
        if (digest(readFileSync(join(root,'public',task.project_id,path)))!==expected) throw Error('SOURCE_CHANGED')
      }
      verified.add(task.source_digest)
    }
    const result=results.get(id)
    let status='missing'
    if (result) {
      if (result.task_digest!==hash) throw Error('STALE_RESULT')
      if (['unavailable','tool_error','host_error','source_changed','project_error','verifier_error',
        'invalid_observation'].includes(result.status)) status=result.status
      else if (result.status==='answered'&&Object.hasOwn(result,'answer')) {
        status=accepts(task,result.answer,oracle.expected)?'passed':'answer_mismatch'
      } else throw Error('INVALID_RESULT')
    }
    rows.push({task_id:id,domain:task.domain,family:task.family,status})
  }
  if (verified.size!==manifest.projects) throw Error('PROJECT_COUNT_MISMATCH')
  function summarize(group) {
    const counts={}
    for (const {status} of group) counts[status]=(counts[status]??0)+1
    return {total:group.length,passed:counts.passed??0,counts}
  }
  const groups=fn=>Object.fromEntries([...Map.groupBy(rows,fn)].map(([k,v])=>[k,summarize(v)]))
  return {mode:'offline-answers',tasks_digest:manifest.tasks_digest,overall:summarize(rows),
    byDomain:groups(r=>r.domain),byFamily:groups(r=>r.domain+'.'+r.family),rows}
}

if (import.meta.main) {
  const [root,file,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: read-score.mjs DATASET SUBMISSIONS NEW_REPORT')
  const report=score(root,parseRows(readFileSync(file,'utf8')))
  writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log(report.overall)
  if (report.overall.passed!==report.overall.total) process.exitCode=1
}
