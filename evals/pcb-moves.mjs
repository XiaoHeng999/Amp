// Host-only native benchmark, simulated approval, generated fixtures only.
import {execFileSync} from 'node:child_process'
import {appendFileSync,cpSync,existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {inspectPcb,locateFootprint} from '../host/dist/src/domains/pcb/inspection.js'
import {planFootprintMove} from '../host/dist/src/domains/pcb/move-plan.js'
import {createFootprintCandidate,MoveViolation} from '../host/dist/src/domains/pcb/move.js'
import {renderMoveOverlay} from '../host/dist/src/domains/pcb/move-preview.js'

const [out,start='42',rounds='3']=process.argv.slice(2)
const first=Number(start),count=Number(rounds)
const tools={cli:process.env.AMP_KICAD_CLI,python:process.env.AMP_PCB_PYTHON}
if (!out||!tools.cli||!tools.python||!Number.isSafeInteger(first)||first<0||
    !Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(first+count)) {
  throw Error('Set AMP_KICAD_CLI and AMP_PCB_PYTHON, then run pcb-moves.mjs NEW_DIR [SEED] [ROUNDS]')
}
const root=resolve(out)
mkdirSync(root)
const rows=[]
const save=(file,data)=>writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
const generate=fileURLToPath(new URL('../scripts/pcb/rule_cases.py',import.meta.url))
for(let seed=first;seed<first+count;seed++) {
  const dir=join(root,String(seed))
  const data=join(dir,'fixtures')
  execFileSync(process.env.PYTHON??'python3',[generate,data,'--seed',String(seed)],{timeout:10000})
  const x=6+seed%4,y=8+seed%5
  const cases=[
    ['M01','base',2,0,'candidate'],
    ['M02','base',-1.5,2,'candidate'],
    ['M03','base',2,0,'FOOTPRINT_LOCKED'],
    ['M04','base',-x,0,'OUTSIDE_BOARD'],
    ['M05','base',24-x,0,'FOOTPRINT_COLLISION'],
    ['M06','base',24-x-1.05,0,'clearance'],
    ['M07','routed',-2,0,'unconnected_items'],
    ['M08','base',2,0,'STALE_OR_UNAPPROVED_MOVE'],
    ['M09','base',2,0,'STALE_OR_UNAPPROVED_MOVE'],
    ['M10','disconnected',2,0,'BASELINE_DRC_ERRORS'],
    ['M11','base',2,0,'TARGET_NOT_FOUND'],
  ]
  for(const [id,variant,dxMm,dyMm,expected] of cases) {
    const folder=join(dir,id)
    const input={root:join(folder,'input'),stem:'demo',outputRoot:join(folder,'artifacts'),
      version:1,reference:id==='M03'?'R1':id==='M11'?'U99':'J1',dxMm,dyMm}
    mkdirSync(folder)
    cpSync(join(data,variant),input.root,{recursive:true})
    const row={id,seed,variant,expected,status:'failed'}
    const started=performance.now()
    try {
      const read=()=>readPcbProject(input.root,input.stem)
      const original=read()
      save(join(folder,'task.json'),{id,seed,variant,sourceDigest:original.digest,
        reference:input.reference,dxMm,dyMm,approval:id==='M08'?'denied':'simulated'})
      let plan,result,actual,beforeDigest=original.digest
      try {
        plan=planFootprintMove(input)
        if (id==='M09') {
          writeFileSync(join(input.root,'demo.kicad_pro'),'{"external":true}')
          beforeDigest=read().digest
        }
        result=await createFootprintCandidate(tools,input,id==='M08'?'':plan.fingerprint)
        actual='candidate'
      } catch(error) {
        actual=error.message
        if(error instanceof MoveViolation) {
          actual=error.delta.added.some(f=>f.rule===expected&&f.severity==='error')?expected:error.message
          result=error
        }
      }
      row.actual=actual
      if(result) {
        for (const key of ['before','after']) {
          save(join(folder,key+'.json'),result[key].summary)
          writeFileSync(join(folder,key+'.raw.json'),result[key].raw)
        }
        save(join(folder,'delta.json'),result.delta)
        row.newRules=result.delta.added.map(f=>f.rule)
        writeFileSync(join(folder,'overlay.svg'),renderMoveOverlay(original.board,plan,result.delta.added,
          result instanceof MoveViolation?'rejected':'candidate'))
      }
      assert.equal(read().digest,beforeDigest,'source modified by execution')
      assert.equal(existsSync(join(input.outputRoot,'pcb-v1')),expected==='candidate')
      assert.equal(actual,expected)
      if(expected==='candidate') {
        const candidate=readPcbProject(result.artifact.path,input.stem)
        const report=inspectPcb(candidate)
        const target=locateFootprint(report,'J1').matches[0]
        assert.equal(target.xMm,x+dxMm)
        assert.equal(target.yMm,y+dyMm)
        assert.equal(target.locked,false)
        assert.equal(result.after.summary.errors,0)
        assert.equal(result.delta.added.length,0)
        assert.deepEqual(locateFootprint(report,'R1'),locateFootprint(inspectPcb(original),'R1'))
        row.artifactDigest=candidate.digest
      }
      row.status='passed'
    } catch(error) {row.error=error.message}
    row.elapsedMs=Math.round(performance.now()-started)
    rows.push(row)
    appendFileSync(join(root,'results.jsonl'),JSON.stringify(row)+'\n')
    if(row.error) console.error(seed,id,row.error)
  }
}
const score=items=>({passed:items.filter(r=>r.status==='passed').length,total:items.length})
const summary={mode:'native-kiCad-scripted',first,count,overall:score(rows),
  candidates:score(rows.filter(r=>r.expected==='candidate')),rejections:score(rows.filter(r=>r.expected!=='candidate')),
  byFamily:Object.fromEntries([...new Set(rows.map(r=>r.id))].map(id=>[id,score(rows.filter(r=>r.id===id))]))}
save(join(root,'summary.json'),summary)
console.log(summary)
if(summary.overall.passed!==rows.length) process.exitCode=1
