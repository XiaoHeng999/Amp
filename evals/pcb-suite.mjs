// Offline: the runner only copies the allowlisted project files into each fresh workspace.
import {isDeepStrictEqual} from 'node:util'
import {createHash} from 'node:crypto'
import {appendFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {dispatcherForRun} from '../host/dist/src/tools/dispatcher.js'
import {registerPcb} from '../host/dist/src/tools/pcb.js'
import {renderPcbSvg} from '../host/dist/src/domains/pcb/preview.js'
import {workspaceTrial} from './workspace-trial.mjs'

const [root,out]=process.argv.slice(2)
if (!root || !out) throw Error('Usage: node evals/pcb-suite.mjs SUITE NEW_REPORT_DIR')
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const projects=read(join(root,'projects.json'))
if (!Array.isArray(projects)||!projects.length||new Set(projects).size!==projects.length||
    projects.some(id=>typeof id!=='string'||!/^PCB-\d+$/.test(id))) throw Error('INVALID_PROJECT_LIST')
mkdirSync(out)
const rows=[]
function record(row) {
  rows.push(row)
  appendFileSync(join(out,'results.jsonl'),JSON.stringify(row)+'\n')
}

const tasks={
  overview:async call=>{
    const b=await call('inspect_board')
    return {version:b.version,layers:b.layers.map(l=>l.name),components:b.footprintCount,networks:b.networkCount}
  },
  outline:async call=>{
    const {outline:o}=await call('inspect_board')
    return {status:o.status,slots:o.slots,gaps:o.gaps.length}
  },
  location:async call=>{
    const result=await call('inspect_footprint',{reference:'J1'})
    if (result.status!=='found') return {status:result.status,count:result.matches.length}
    const fp=result.matches[0]
    return {status:result.status,id:fp.id,x:fp.xMm,y:fp.yMm,angle:fp.angleDeg,layer:fp.layer,locked:fp.locked}
  },
  pads:async call=>{
    const result=await call('inspect_footprint',{reference:'J1'})
    if (result.status!=='found') return {status:result.status}
    return {status:result.status,nets:result.matches[0].pads.sort((a,b)=>Number(a.number)-Number(b.number)).map(p=>p.net)}
  },
  network:async call=>{
    const result=await call('inspect_network',{network:'GND'})
    return result.pads.map(p=>p.id+':'+p.number).sort()
  },
  absent:async call=>(await call('inspect_footprint',{reference:'U99'})).status,
  dependencies:async call=>{
    const {manifest}=await call('inspect_board')
    return {missing:manifest.filter(m=>m.kind==='model'&&m.status==='missing').map(m=>m.path),
      rules:manifest.find(m=>m.path==='demo.kicad_dru')?.status}
  },
  coverage:async call=>{
    const b=await call('inspect_board')
    return {drc:b.drc,erc:b.erc}
  },
}

async function trial(id) {
  const dir=join(root,id)
  const bytes=readFileSync(join(dir,'task.json'))
  const task=JSON.parse(bytes.toString('utf8'))
  const oracle=read(join(dir,'private','answers.json'))
  const files=Object.keys(task.files)
  if (task.id!==id||task.version!=='pcb.read.v1'||digest(bytes)!==oracle.taskDigest||
      !files.includes('demo.kicad_pcb')||!files.includes('demo.kicad_pro')||
      files.some(f=>!['demo.kicad_pcb','demo.kicad_pro','demo.kicad_dru'].includes(f))||
      Object.keys(tasks).some(f=>!task.questions[f]||oracle.expected[f]==null)) throw Error('INVALID_TASK')
  await workspaceTrial(async({db,dir:workspace,launch})=>{
    const path='src/demo.kicad_pcb'
    for (const f of files) {
      const data=readFileSync(join(dir,'project',f))
      if (digest(data)!==task.files[f]) throw Error('PROJECT_DIGEST_MISMATCH')
      writeFileSync(join(workspace,'src',f),data,{flag:'wx'})
    }
    for (const [family,solve] of Object.entries(tasks)) {
      const row={id,family,variant:oracle.variant,status:'host_error',steps:[]}
      const start=performance.now()
      try {
        const [{runId}]=launch([{goal:task.questions[family],target:'report.txt',after:0,readRoots:['src']}],[])
        const dispatcher=dispatcherForRun(db,workspace,runId)
        let revision
        async function call(tool,params={}) {
          if (tool!=='inspect_board'&&!revision) await call('inspect_board')
          const args={path,...params,...(revision?{digest:revision}:{})}
          const step={tool,args}
          row.steps.push(step)
          row.status='tool_error'
          const data=JSON.parse((await registerPcb(dispatcher,tool).dispatch(id+'-'+family+'-'+row.steps.length,args)).content)
          step.observation=data
          if (!data.digest||data.boardDigest!==task.files['demo.kicad_pcb']||
              (revision && revision!==data.digest)) throw Error('INCONSISTENT_EVIDENCE')
          revision=data.digest
          return data
        }
        row.answer=await solve(call)
        if (files.some(f=>digest(readFileSync(join(workspace,'src',f)))!==task.files[f])) {
          row.status='source_changed'
        } else {
          row.status=isDeepStrictEqual(row.answer,oracle.expected[family])?'passed':'answer_mismatch'
        }
      } catch(error) {row.error=error.message}
      row.elapsedMs=performance.now()-start
      record(row)
    }
    for(const view of ['front','back']) {
      writeFileSync(join(out,id+'-'+view+'.svg'),renderPcbSvg(readFileSync(join(workspace,path)),view))
    }
  })
}
const previewErrors=[]
for (const id of projects) {
  try {await trial(id)}
  catch(error) {
    const missing=Object.keys(tasks).filter(f=>!rows.some(row=>row.id===id&&row.family===f))
    if (!missing.length) previewErrors.push({id,error:error.message})
    for(const family of missing) record({id,family,status:'project_error',error:error.message,steps:[]})
  }
}
const score=items=>({total:items.length,passed:items.filter(row=>row.status==='passed').length})
const summary={mode:'scripted-host',drc:'not_run',erc:'not_run',projects:projects.length,
  overall:score(rows),calls:rows.reduce((n,r)=>n+r.steps.length,0),previewErrors,
  byFamily:Object.fromEntries(Object.keys(tasks).map(f=>[f,score(rows.filter(row=>row.family===f))]))}
writeFileSync(join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n')
console.log(summary)
if (summary.overall.passed!==rows.length||previewErrors.length) process.exitCode=1
