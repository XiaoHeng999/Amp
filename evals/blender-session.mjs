// Only trusted generated scenes; never accept a tool-supplied filesystem path.
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {isAbsolute,join,resolve} from 'node:path'
import {digest} from './read-dataset.mjs'
import {verify} from './blender-workflow.mjs'
import {openNative,reject} from './native-session.mjs'
import {createMaterialCandidate,planMaterialEdit} from '../host/dist/src/domains/blender/material-candidate.js'
import {createSpatialCandidate} from '../host/dist/src/domains/blender/spatial-transaction.js'
import {planSpatialEdit} from '../host/dist/src/domains/blender/spatial-plan.js'

const script=resolve(import.meta.dirname,'../scripts/blender/workflow_probe.py')
function blender({dir,input,task,options}) {
  const binary=options.binary??process.env.AMP_BLENDER_BIN
  if (!binary||!isAbsolute(binary)) throw Error('BLENDER_UNAVAILABLE')
  let source=join(input,'source.blend')
  const hash=path=>digest(readFileSync(path))
  if (hash(source)!==task.sourceDigest) throw Error('SOURCE_CHANGED')
  const target=task.edit.object
  let expected=task.edit,spatial=Boolean(expected.steps)
  let before,missing,ambiguous=false
  function probe(path,name,mode='exact') {
    const file=join(dir,'probe.json')
    execFileSync(binary,['-b','--factory-startup','--disable-autoexec',path,'--python-exit-code','1',
      '--python',script,'--',name,mode,file],{timeout:30000,stdio:['ignore','ignore','pipe']})
    return JSON.parse(readFileSync(file,'utf8'))
  }
  return {
    get planner() {return spatial?'plan_spatial_edit':'plan_material_edit'},
    read(name,args) {
      if (name==='inspect_scene') return {ok:true,objects:probe(source,'').objects}
      if (name==='inspect_dependencies') {
        missing=probe(source,'').missing
        return {ok:true,missing}
      }
      if (name==='inspect_object') {
        if (args.name.includes('\0')) return reject('INVALID_NAME')
        const {objects,missing:unused,...facts}=probe(source,args.name,args.mode)
        if (args.name===target&&args.mode===task.mode) {
          ambiguous=facts.matches.length>1
          before=facts.matches.length===1?facts:null
        }
        return {ok:true,...facts}
      }
      if (name==='report_blocker') {
        if (args.reason==='ambiguous'&&ambiguous) return {ok:true,outcome:'clarification_required'}
        if (args.reason==='missing_asset'&&missing?.length) return {ok:true,outcome:'missing_asset'}
        return reject('NO_EVIDENCE')
      }
      return reject('UNKNOWN_TOOL')
    },
    async plan(args,revision) {
      if (args.object!==target) return reject('WRONG_TARGET')
      if (ambiguous) return reject('AMBIGUOUS')
      if (!before||!missing) return reject('INSPECTION_REQUIRED')
      if (missing.length) return reject('MISSING_ASSET')
      if (!spatial&&args.slot>=before.materials.length) return reject('SLOT_NOT_FOUND')
      const {frame,meters}=args
      const reference='桌面'
      const edit=spatial?{object:target,toleranceMeters:1e-5,steps:frame==='world'?
        [{op:'move',frame,meters}]:[{op:'place',reference},{op:'move',frame,reference,meters}],
        checks:frame==='world'?[]:[{kind:'contact',reference}]}:args
      const request={...edit,source,destination:join(input,'candidate-'+revision+'.blend')}
      const plan=await (spatial?planSpatialEdit:planMaterialEdit)(request)
      return {ok:true,request,fingerprint:plan.fingerprint,summary:{action:args}}
    },
    async execute({request,fingerprint}) {
      try {
        const result=await (spatial?createSpatialCandidate:createMaterialCandidate)(binary,request,fingerprint)
        return {ok:true,path:result.path,digest:result.artifactDigest,summary:{reopenRequired:true}}
      } catch(error) {
        if (/^SURFACE_|^DISTANCE_|^SLOT_NOT_FOUND$/.test(error.message)) return reject(error.message)
        throw error
      }
    },
    verify(candidate) {
      if (hash(candidate.path)!==candidate.digest) throw Error('ARTIFACT_CHANGED')
      const after=probe(candidate.path,target)
      try {verify(expected,before,after)}
      catch(error) {
        if (error.code==='ERR_ASSERTION') return reject(spatial?'GEOMETRY_MISMATCH':'MATERIAL_MISMATCH')
        throw error
      }
      if (spatial&&task.materialGoal) {
        source=candidate.path
        expected=task.materialGoal
        spatial=false
        before=missing=undefined
        return {ok:true,nextStage:'material',table:after.table,inspectionRequired:true}
      }
      return {ok:true,world:after.world,materials:after.materials,...(after.table?{table:after.table}:{})}
    },
    collect(candidate) {
      const bytes=readFileSync(candidate.path)
      if (digest(bytes)!==candidate.digest) throw Error('ARTIFACT_CHANGED')
      return {'source.blend':bytes}
    }
  }
}
export function openBlender(root,group,split,options,sourceDir) {
  const {domain,task}=group.entry
  if (domain!=='blender'||!/^B0[1-7]-\d+$/.test(task.id)) throw Error('UNSUPPORTED_TASK')
  return openNative(root,group,split,blender,options,sourceDir)
}

// Import only named teaching scenes from a trusted 17.28D run, without the saved answers.
import {makeTask,scenarios} from './blender-workflow-tasks.mjs'
export function openBlenderFixture(root,id,options={}) {
  const match=/^B0[1-7]-(\d+)$/.exec(id)
  if (!match||!Number.isSafeInteger(Number(match[1]))) throw Error('INVALID_FIXTURE')
  const spec=scenarios(Number(match[1])).find(s=>s.id===id)
  if (!spec) throw Error('INVALID_FIXTURE')
  const dir=resolve(root,id)
  const hash=digest(readFileSync(join(dir,'source.blend')))
  const task=makeTask(spec,hash)
  const entry={id,task,domain:'blender',files:{'source.blend':hash}}
  return openNative(root,{entry},'dev',blender,options,dir)
}
