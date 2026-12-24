import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {inspectPcb,inspectNetwork,locateFootprint} from '../host/dist/src/domains/pcb/inspection.js'
import {planFootprintMove} from '../host/dist/src/domains/pcb/move-plan.js'
import {createFootprintCandidate,MoveViolation} from '../host/dist/src/domains/pcb/move.js'
import {openNative,reject} from './native-session.mjs'

function pcb({dir,input,task,options}) {
  const tools={cli:options.cli??process.env.AMP_KICAD_CLI,python:options.python??process.env.AMP_PCB_PYTHON}
  const project=readPcbProject(input,'demo')
  if (project.digest!==task.sourceDigest) throw Error('SOURCE_CHANGED')
  const board=inspectPcb(project)
  const target=locateFootprint(board,task.reference)
  let networkChecked=false,targetChecked=false
  function reopen(c) {
    const output=readPcbProject(c.path,'demo')
    if (output.digest!==c.digest) throw Error('ARTIFACT_CHANGED')
    return output
  }
  return {
    planner:'plan_footprint_move',
    read(name,args) {
      if (name==='inspect_board') return {ok:true,networks:board.networks,components:board.footprints.length,
        references:board.footprints.map(fp=>fp.reference)}
      if (name==='inspect_network') {
        const result=inspectNetwork(board,args.network)
        if (args.network===task.network&&result.pads.some(p=>p.reference===task.reference)) networkChecked=true
        return {ok:true,...result}
      }
      if (name==='inspect_footprint') {
        if (args.reference===task.reference) targetChecked=true
        return {ok:true,...locateFootprint(board,args.reference)}
      }
      return reject('UNKNOWN_TOOL')
    },
    plan(args,version) {
      if (!networkChecked||!targetChecked) return reject('INSPECTION_REQUIRED')
      if (args.reference!==task.reference) return reject('WRONG_TARGET')
      const request={root:input,stem:'demo',outputRoot:join(dir,'artifacts'),version,...args}
      try {
        const {from,to,fingerprint}=planFootprintMove(request)
        return {ok:true,request,fingerprint,summary:{from,to}}
      } catch(error) {
        if (['OUTSIDE_BOARD','FOOTPRINT_COLLISION','FOOTPRINT_LOCKED','INVALID_MOVE'].includes(error.message)) {
          return reject(error.message)
        }
        throw error
      }
    },
    async execute({request,fingerprint}) {
      if (!tools.cli||!tools.python) return {...reject('KICAD_UNAVAILABLE'),outcome:'unavailable'}
      try {
        const result=await createFootprintCandidate(tools,request,fingerprint)
        return {ok:true,path:result.artifact.path,digest:result.after.summary.projectDigest,
          summary:{errors:result.after.summary.errors,added:result.delta.added}}
      } catch(error) {
        if (!(error instanceof MoveViolation)) throw error
        return {...reject('PCB_NEW_VIOLATIONS'),added:error.delta.added.map(({rule,severity})=>({rule,severity}))}
      }
    },
    verify(candidate) {
      const actual=locateFootprint(inspectPcb(reopen(candidate)),task.reference)
      const before=target.matches[0],after=actual.matches[0]
      if (actual.status!=='found'||after.id!==before.id||after.locked||
          Math.abs(after.xMm-before.xMm-task.dxMm)>1e-6||Math.abs(after.yMm-before.yMm-task.dyMm)>1e-6) {
        return reject('POSITION_MISMATCH')
      }
      return {ok:true,xMm:after.xMm,yMm:after.yMm,added:candidate.summary.added}
    },
    collect(c) {
      return Object.fromEntries(reopen(c).files.map(file=>[file,readFileSync(join(c.path,file))]))
    }
  }
}
export function openPcb(root,group,split,options) {
  if (group.entry.domain!=='pcb') throw Error('UNSUPPORTED_TASK')
  return openNative(root,group,split,pcb,options)
}
