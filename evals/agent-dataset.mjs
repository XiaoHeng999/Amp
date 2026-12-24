// Evaluator-side export. Keep answers, decisions and artifacts out of the policy input.
import {existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual as equal} from 'node:util'
import {digest} from './read-dataset.mjs'
import {failures} from './episode-report.mjs'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
export function record(row,episode,files,run) {
  const {id,split,domain,provenance,passed,error}=row
  const {initial=null,history=[],score=null}=episode??{}
  if (!['pcb','blender','code','search'].includes(domain)||typeof passed!=='boolean'||
      (!episode&&(!error||passed))||!equal(row.score??null,score)) throw Error('INVALID_ROW')
  if (episode&&(!initial?.instruction||!Array.isArray(history)||score?.turns!==history.length||
    history.some(({turn,request,response},i)=>turn!==i+1||(passed&&!['describe','call'].includes(request?.op))||
      typeof response?.ok!=='boolean'||typeof response.done!=='boolean'||(response.done&&turn!==history.length))))
    throw Error('INVALID_HISTORY')
  const decision=!passed?'failed':score?.decision??(domain==='search'?'answered':'delivered')
  if (passed) {
    if (!['refused','delivered','answered'].includes(decision)||(decision==='refused'&&domain!=='pcb')||
        (decision==='answered')!==(domain==='search')) throw Error('INVALID_DECISION')
    const last=history.at(-1)
    const terminal=decision==='refused'?'report_blocker':domain==='search'?'submit_answer':
      domain==='code'?'publish_project':'publish_candidate'
    if (error||score?.status!=='passed'||!last?.response.done||!last.response.ok||
        last.request.op!=='call'||last.request.name!==terminal) throw Error('INVALID_TERMINAL')
  }
  if ((decision==='delivered')!==(files.length>0)) throw Error('INVALID_DELIVERY')
  return {version:'amp.agent.episode.v1',id,domain,split,provenance:provenance??null,
    policy:run.policy,mode:run.mode,initial,history,score,passed,decision,error:error??null,
    events:failures(history).map(([turn,code])=>({turn,code})),files}
}

export function datasetRows(root) {
  const run=read(join(root,'summary.json'))
  const seen=new Set()
  const rows=run.rows.map(row=>{
    if (!/^[\w-]+$/.test(row.id)||seen.has(row.id)) throw Error('INVALID_ID')
    seen.add(row.id)
    const folder=join(root,row.id),file=join(folder,'episode.json'),dir=join(folder,'candidate')
    const files=existsSync(dir)?readdirSync(dir,{withFileTypes:true}).map(entry=>{
      if (!entry.isFile()) throw Error('INVALID_FILE')
      const bytes=readFileSync(join(dir,entry.name))
      return {name:entry.name,sha256:digest(bytes),bytes:bytes.length}
    }).sort((a,b)=>a.name.localeCompare(b.name)):[]
    return record(row,existsSync(file)?read(file):null,files,run)
  })
  if (!rows.length||!run.mode||!run.policy||rows.length!==run.overall?.total||
    rows.filter(r=>r.passed).length!==run.overall.passed) throw Error('INVALID_TOTAL')
  return {run,rows}
}

export function exportDataset(root,out) {
  const {rows}=datasetRows(root)
  const text=rows.map(r=>JSON.stringify(r)+'\n').join('')
  writeFileSync(out,text,{flag:'wx'})
  return {rows:rows.length,sha256:digest(text)}
}

if (import.meta.main) console.log(exportDataset(process.argv[2],process.argv[3]))
