// Trusted fixtures only. Never accepts a user scene or real approval.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {appendFileSync,renameSync,copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve,isAbsolute} from 'node:path'
import {sha256,planMaterialEdit,createMaterialCandidate} from '../host/dist/src/domains/blender/material-candidate.js'
import {planSpatialEdit} from '../host/dist/src/domains/blender/spatial-plan.js'
import {createSpatialCandidate} from '../host/dist/src/domains/blender/spatial-transaction.js'
import {makeTask,oracle,scenarios} from './blender-workflow-tasks.mjs'
import {recorder} from './workflow.mjs'
import {grade,summarizeGrades} from './workflow-score.mjs'

const save=(file,x)=>writeFileSync(file,JSON.stringify(x,null,2)+'\n',{flag:'wx'})
const hash=file=>sha256(readFileSync(file))
function blender(binary,script,args,scene) {
  execFileSync(binary,['-b','--factory-startup','--disable-autoexec',...(scene?[scene]:[]),
    '--python-exit-code','1','--python',resolve(import.meta.dirname,'../scripts/blender',script+'.py'),
    '--',...args],{timeout:60000,stdio:['ignore','ignore','pipe']})
}
function close(actual,expected) {
  assert.equal(actual.length,expected.length)
  assert.ok(expected.every((x,i)=>Math.abs(actual[i]-x)<=1e-5),JSON.stringify({actual,expected}))
}
export function verify(edit,before,after) {
  assert.deepEqual(after.matches,[edit.object])
  assert.deepEqual(after.missing,[])
  assert.equal(after.parent,before.parent)
  if (edit.steps) {
    if (edit.steps[0].op==='place') {
      if (edit.anchorOffset) {
        close(after.anchor,before.anchor)
        close(after.table,[...before.anchor.map((v,i)=>v+edit.anchorOffset[i]),0])
      } else close(after.table,edit.steps.at(-1).meters)
    }
    else if (edit.parentTarget) {
      assert.deepEqual(after.parentMatrix,before.parentMatrix)
      close(after.local,edit.parentTarget)
      close(after.world,edit.expectedWorld)
    } else close(after.world,before.world.map((x,i)=>x+edit.steps[0].meters[i]))
    assert.deepEqual(after.materials,before.materials)
  } else {
    close(after.world,before.world)
    assert.deepEqual(after.protected,before.protected)
    if (edit.anchorOffset) {
      close(after.anchor,before.anchor)
      close(after.table,[...before.anchor.map((v,i)=>v+edit.anchorOffset[i]),0])
      assert.ok(before.materials[edit.slot].users.includes('保护对象'))
      assert.ok(before.protected)
    }
    if (before.shared) {
      assert.deepEqual(after.shared,before.shared)
      assert.deepEqual(after.faceSlots,before.faceSlots)
      assert.ok(before.faceSlots.includes(edit.slot)&&before.faceSlots.some(i=>i!==edit.slot))
      const slot=before.materials[edit.slot]
      assert.deepEqual(slot.users,[edit.object,...Object.keys(before.shared)].sort())
      assert.notEqual(after.materials[edit.slot]?.name,slot.name)
    }
    assert.equal(after.materials.length,before.materials.length)
    for (const [i,slot] of after.materials.entries()) {
      if (i!==edit.slot) assert.deepEqual(slot,before.materials[i])
      else {
        close(slot.rgb,edit.rgb.map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4))
        assert.deepEqual(slot.users,[edit.object])
      }
    }
  }
}

export async function execute(binary,dir,task,call,policy) {
  const {edit,mode,sourceDigest}=task
  const {object}=edit
  const source=join(dir,'source.blend'),destination=join(dir,'candidate.blend')
  const input={...edit,source,destination}
  const probe=(path,name,key=object)=>{
    const file=join(dir,name+'.json')
    blender(binary,'workflow_probe',[key,mode,file],path)
    return JSON.parse(readFileSync(file,'utf8'))
  }
  let before,missing
  const inspect=()=>call('object',{name:object,mode},()=>{
    before=probe(source,'before')
    const {matches,parent,world,materials}=before
    if (matches.length!==1) return {matches}
    return edit.steps?{matches,parent,world}:{matches,slots:materials.length,users:materials[edit.slot].users.length}
  })
  const assets=()=>call('assets',{},()=>{
    missing=probe(source,'assets','__resources_only__').missing
    return missing
  })
  for (const read of policy.reverse?[assets,inspect]:[inspect,assets]) await read()
  assert.equal(hash(source),sourceDigest)
  let preservedDigest=sourceDigest
  async function apply() {
    if (before.matches.length!==1) return 'ambiguous'
    if (missing.length) return 'missing_asset'
    let plan
    await call('plan',edit,async()=>{
      plan=await (edit.steps?planSpatialEdit:planMaterialEdit)(input)
      assert.equal(plan.sourceDigest,sourceDigest)
      return 'planned'
    })
    if (!await call('approval',{},()=>policy.approved)) return 'denied'
    if (policy.external) {
      copyFileSync(source,join(dir,'original.blend'))
      copyFileSync(join(dir,'external.blend'),source)
      preservedDigest=hash(source)
      assert.notEqual(preservedDigest,sourceDigest)
    }
    const status=await call('edit',edit,async()=>{
      try {
        const create=edit.steps?createSpatialCandidate:createMaterialCandidate
        const result=await create(binary,input,plan.fingerprint)
        assert.equal(hash(destination),result.artifactDigest)
        save(join(dir,'receipt.json'),result)
        return 'edited'
      } catch(error) {
        if (error.message==='STALE_OR_UNAPPROVED_EDIT') return 'stale'
        throw error
      }
    })
    if (status!=='edited') return status
    await call('reopen',{object},()=>{
      verify(edit,before,probe(destination,'after'))
      return 'verified'
    })
    if (task.steps.some(s=>s.id==='repeat')) await call('repeat',edit,async()=>{
      const next={...input,source:destination,destination:join(dir,'repeat.blend')}
      const again=await createMaterialCandidate(binary,next,(await planMaterialEdit(next)).fingerprint)
      assert.equal(again.unchanged,true)
      assert.equal(hash(destination),hash(next.destination))
      return 'identical'
    })
    return status
  }
  const outcome=await apply()
  const {published}=await call('verify',{},()=>({published:existsSync(destination),
    preserved:hash(source)===preservedDigest,externallyChanged:preservedDigest!==sourceDigest}))
  return call('report',{},()=>({outcome,published}))
}

export async function run(binary,out,first,count) {
  if (!binary||!isAbsolute(binary)||!Number.isSafeInteger(first)||first<0||
      !Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(first+count)) throw Error('INVALID_CONFIGURATION')
  const root=resolve(out),rows=[]
  mkdirSync(root)
  save(join(root,'run.json'),{version:'amp.blender.workflow.v1',first,count})
  for (let seed=first;seed<first+count;seed++) {
    const folder=join(root,String(seed))
    mkdirSync(folder)
    const cases=scenarios(seed)
    save(join(folder,'cases.json'),cases.filter(s=>s.family!=='spatial').map(({outcome,...s})=>s))
    blender(binary,'material_cases',[folder])
    for (const spec of cases) {
      const dir=join(root,spec.id)
      if (spec.family==='spatial') {
        mkdirSync(dir)
        save(join(dir,'layout.json'),{seed,angle:((seed%9)-4)*Math.PI/12,center:[0,0,0]})
        blender(binary,'spatial_scene',[dir])
      } else {
        renameSync(join(folder,spec.id),dir)
      }
      const task=makeTask(spec,hash(join(dir,'source.blend')))
      const expected=oracle(spec,task)
      save(join(dir,'task.json'),task)
      mkdirSync(join(dir,'private'))
      save(join(dir,'private/expected.json'),expected)
      const {trace,call}=recorder(task)
      const row={id:task.id,expected:spec.outcome}
      try {
        row.report=await execute(binary,dir,task,call,{approved:spec.code!=='B09',
          external:spec.family==='E08',reverse:(seed+Number(spec.code.slice(1)))%2===0})
      } catch(error) {row.error=error.message}
      save(join(dir,'trace.json'),trace)
      row.grade=grade(task,trace,expected)
      if (row.grade.status!=='passed'||row.error) console.error(row.id,row.grade.status,row.error)
      rows.push(row)
      appendFileSync(join(root,'results.jsonl'),JSON.stringify(row)+'\n')
    }
  }
  const summarize=group=>summarizeGrades(group.map(r=>r.grade))
  const summary={mode:'scripted-host-simulated-approval',overall:summarize(rows),
    deliveries:summarize(rows.filter(r=>r.expected==='edited')),
    rejections:summarize(rows.filter(r=>r.expected!=='edited'))}
  save(join(root,'summary.json'),summary)
  return summary
}
if (import.meta.main) {
  const [out,seed='42',count='1']=process.argv.slice(2)
  if (!out) throw Error('Set AMP_BLENDER_BIN and run blender-workflow.mjs NEW_DIR [SEED] [COUNT]')
  const {overall}=await run(process.env.AMP_BLENDER_BIN,out,Number(seed),Number(count))
  console.log(overall)
  if (overall.total!==overall.passed) process.exitCode=1
}
