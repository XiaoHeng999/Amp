// Import trusted scripted Host reports and challenge the answer verifier.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {parseRows,score} from './read-score.mjs'

const read=path=>parseRows(readFileSync(path,'utf8'))
export function convert(task,row) {
  const result={task_id:task.task_id,task_digest:digest(JSON.stringify(task)),status:row.status}
  if (!['passed','answer_mismatch'].includes(row.status)) return result
  const pcb=task.domain==='pcb'
  const steps=pcb?row.steps:[{...row.action,observation:row.observation}]
  const path=pcb?'src/demo.kicad_pcb':'src/sample.blend'
  const source=task.files[path]
  if (steps.length!==task.allowed_tools.length||steps.some(({tool,args,observation},i)=>
    tool!==task.allowed_tools[i]||args.path!==path||
    (pcb?observation.boardDigest!==source||!observation.digest||
      (i>0&&(args.digest!==steps[0].observation.digest||observation.digest!==args.digest)):
      row.sourceDigest!==source||args.digest!==source||observation.digest!==source))) {
    throw Error('TRACE_MISMATCH '+task.task_id)
  }
  return {...result,status:'answered',answer:row.answer}
}

function mutate(value) {
  if (typeof value==='number') return value+1
  if (typeof value==='boolean') return !value
  if (typeof value==='string') return value+'?'
  if (Array.isArray(value)) return value.length?[mutate(value[0]),...value.slice(1)]:['extra']
  if (value&&typeof value==='object') {
    const key=Object.keys(value)[0]
    if (key) return {...value,[key]:mutate(value[key])}
  }
  return 'unexpected'
}

export function replay(root,pcb,blender,out) {
  const tasks=new Map(read(join(root,'public/tasks.jsonl')).map(t=>[t.task_id,t]))
  const rows=[]
  for (const [domain,dir] of Object.entries({pcb,blender})) {
    for (const row of read(join(dir,'results.jsonl'))) {
      const id=(domain==='pcb'?row.id:row.project)+'.'+row.family
      const task=tasks.get(id)
      if (task?.domain!==domain) throw Error('UNKNOWN_TASK '+id)
      rows.push(convert(task,row))
    }
  }
  const report=score(root,rows)
  const passed=new Set(report.rows.filter(r=>r.status==='passed').map(r=>r.task_id))
  const negatives=rows.filter(r=>passed.has(r.task_id)).map(r=>({...r,answer:mutate(r.answer)}))
  const audit=score(root,negatives)
  const accepted=audit.rows.filter(r=>r.status==='passed').map(r=>r.task_id)
  report.negativeControls={injected:negatives.length,rejected:audit.overall.counts.answer_mismatch??0,accepted}
  mkdirSync(out)
  for (const [name,data] of [['submissions',rows],['mutations',negatives]]) {
    writeFileSync(join(out,name+'.jsonl'),data.map(r=>JSON.stringify(r)+'\n').join(''))
  }
  writeFileSync(join(out,'summary.json'),JSON.stringify(report,null,2)+'\n')
  return report
}

if (import.meta.main) {
  if (process.argv.length!==6) throw Error('Usage: read-replay.mjs DATASET PCB_REPORT BLENDER_REPORT NEW_DIR')
  const {overall,negativeControls}=replay(...process.argv.slice(2))
  console.log({overall,negativeControls})
  if (overall.passed!==overall.total||negativeControls.rejected!==negativeControls.injected) process.exitCode=1
}
