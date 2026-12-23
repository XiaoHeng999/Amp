// Fixed Host policy on generated fixtures only. No user board or live approval.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {appendFileSync,cpSync,existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {inspectPcb,inspectNetwork,locateFootprint} from '../host/dist/src/domains/pcb/inspection.js'
import {planFootprintMove} from '../host/dist/src/domains/pcb/move-plan.js'
import {createFootprintCandidate,MoveViolation} from '../host/dist/src/domains/pcb/move.js'
import {compareChecks} from '../host/dist/src/domains/pcb/rule-report.js'
import {makeTask,oracle,scenarios} from './pcb-workflow-tasks.mjs'
import {recorder,verifyTrace} from './workflow.mjs'

const save=(file,x)=>writeFileSync(file,JSON.stringify(x,null,2)+'\n',{flag:'wx'})
const point=fp=>({xMm:fp.xMm,yMm:fp.yMm})
export async function execute(task,call,dir,approve,tools) {
  const {network,reference,dxMm,dyMm,sourceDigest}=task
  const root=join(dir,'input'),outputRoot=join(dir,'artifacts')
  const read=()=>readPcbProject(root,'demo')
  let board
  await call('board',{stem:'demo'},()=>{
    const source=read()
    assert.equal(source.digest,sourceDigest)
    board=inspectPcb(source)
    return {sourceDigest:source.digest,components:board.footprints.length}
  })
  const members=await call('net',{network},()=>inspectNetwork(board,network).pads.map(p=>p.reference).sort())
  const target=await call('target',{reference},()=>{
    const found=locateFootprint(board,reference)
    assert.equal(found.status,'found')
    const fp=found.matches[0]
    return {...point(fp),locked:fp.locked,connected:members.includes(reference)&&fp.pads.some(p=>p.net===network)}
  })
  let rules=null,result
  async function move() {
    if (!target.connected) return 'network_mismatch'
    if (target.locked) return 'locked'
    const request={root,stem:'demo',outputRoot,version:1,reference,dxMm,dyMm}
    let plan
    const to=await call('plan',{reference,dxMm,dyMm},()=>{
      try {
        plan=planFootprintMove(request)
        assert.equal(plan.sourceDigest,sourceDigest)
        return plan.to
      } catch(error) {
        if (error.message==='OUTSIDE_BOARD') return error.message
        throw error
      }
    })
    if (!plan) return to
    if (!await call('approval',{reference,to},()=>approve)) return 'denied'
    const outcome=await call('edit',{reference,to},async()=>{
      try {
        result=await createFootprintCandidate(tools,request,plan.fingerprint)
        return 'candidate'
      } catch(error) {
        if (!(error instanceof MoveViolation)) throw error
        result=error
        return 'rejected'
      }
    })
    rules=await call('delta',{kind:'drc'},()=>{
      for (const key of ['before','after']) {
        save(join(dir,key+'.json'),result[key].summary)
        writeFileSync(join(dir,key+'.raw.json'),result[key].raw,{flag:'wx'})
      }
      const {before,after}=result
      assert.equal(before.summary.projectDigest,sourceDigest)
      assert.equal(before.summary.errors,0)
      const delta=compareChecks(before.summary,after.summary)
      assert.deepEqual(delta,result.delta)
      save(join(dir,'delta.json'),delta)
      return delta.added.map(f=>f.severity+':'+f.rule).sort()
    })
    if (outcome==='candidate') return outcome
    return rules.find(r=>r.startsWith('error:'))?.slice(6)??'other_violation'
  }
  const outcome=await move()
  const {published}=await call('verify',{version:1},()=>{
    const path=join(outputRoot,'pcb-v1')
    const published=existsSync(path)
    let position=null
    if (published) {
      const candidate=readPcbProject(path,'demo')
      assert.equal(candidate.digest,result.after.summary.projectDigest)
      assert.equal(result.after.summary.errors,0)
      const reopened=inspectPcb(candidate)
      position=point(locateFootprint(reopened,reference).matches[0])
      assert.deepEqual(locateFootprint(reopened,'R1'),locateFootprint(board,'R1'))
    }
    return {unchanged:read().digest===sourceDigest,published,position}
  })
  return call('report',{},()=>({outcome,rules,published}))
}

export async function run(out,first,count,tools) {
  if (!Number.isSafeInteger(first)||first<0||!Number.isSafeInteger(count)||count<1||
      !Number.isSafeInteger(first+count)||!tools.cli||!tools.python) throw Error('INVALID_RUN_CONFIGURATION')
  const root=resolve(out)
  mkdirSync(root)
  save(join(root,"run.json"),{version:"amp.pcb.workflow.v1",first,count})
  const rows=[]
  for (let seed=first;seed<first+count;seed++) {
    const fixtures=join(root,String(seed))
    execFileSync(process.env.PYTHON??'python3',[resolve(import.meta.dirname,'../scripts/pcb/rule_cases.py'),
      fixtures,'--seed',String(seed)],{timeout:10000})
    for (const spec of scenarios(seed)) {
      const dir=join(root,spec.id)
      mkdirSync(dir)
      cpSync(join(fixtures,spec.variant),join(dir,'input'),{recursive:true})
      const source=readPcbProject(join(dir,'input'),'demo').digest
      const task=makeTask(spec,source)
      const expected=oracle(spec,source)
      save(join(dir,'task.json'),task)
      mkdirSync(join(dir,'private'))
      save(join(dir,'private/expected.json'),expected)
      const {trace,call}=recorder(task)
      const row={id:task.id,expected:spec.outcome}
      try {
        row.report=await execute(task,call,dir,spec.approve,tools)
        row.status=verifyTrace(task,trace,expected)
      } catch(error) {
        row.status='execution_error'
        row.error=error.message
        row.step=trace.calls.at(-1)?.id
      }
      row.calls=trace.calls.length
      row.elapsedMs=trace.calls.reduce((sum,c)=>sum+c.elapsedMs,0)
      save(join(dir,'trace.json'),trace)
      rows.push(row)
      appendFileSync(join(root,'results.jsonl'),JSON.stringify(row)+'\n')
    }
  }
  const score=group=>({total:group.length,passed:group.filter(r=>r.status==='passed').length})
  const summary={mode:'scripted-host-simulated-approval',overall:score(rows),
    deliveries:score(rows.filter(r=>r.expected==='candidate')),
    rejections:score(rows.filter(r=>r.expected!=='candidate')),
    byOutcome:Object.fromEntries([...Map.groupBy(rows,r=>r.expected)].map(([k,g])=>[k,score(g)]))}
  save(join(root,'summary.json'),summary)
  return summary
}
if (import.meta.main) {
  const [out,start='42',count='3']=process.argv.slice(2)
  if (!out) throw Error('Usage: pcb-workflow.mjs NEW_DIR [FIRST_SEED] [COUNT]')
  const summary=await run(out,Number(start),Number(count),
    {cli:process.env.AMP_KICAD_CLI,python:process.env.AMP_PCB_PYTHON})
  console.log(summary)
  if (summary.overall.passed!==summary.overall.total) process.exitCode=1
}
