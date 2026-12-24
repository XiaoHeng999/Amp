import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {isDeepStrictEqual as equal} from 'node:util'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {inspectPcb} from '../host/dist/src/domains/pcb/inspection.js'
import {layout} from './pcb-layout.mjs'
import {constrainedCases} from './pcb-constraints.mjs'
import {grade} from './pcb-refusal.mjs'
import {replan} from './pcb-replan.mjs'
import {environment} from './agent-environment.mjs'
import {reject} from './native-session.mjs'

export function openGroup(src,spec,item,options={}) {
  const {task}=item
  let artifact=null
  const env=environment('pcb_group',task.instruction,()=>{
    artifact=null
    const dir=mkdtempSync(join(tmpdir(),'amp-group-session-'))
    const out=join(dir,'candidate'),attempts=[]
    let targets,blocked,planned,decision,artifactDigest
    let revision=0,approved=false,verified=false
    function check(status,reason) {
      grade(spec,item,{status,reason,targets,attempts,artifactDigest},src,out)
    }
    return {
      close:()=>rmSync(dir,{recursive:true,force:true}),
      metrics:()=>({revision,decision,verified,published:!!artifact,proposals:attempts.length}),
      async call(name,args) {
        const source=readPcbProject(resolve(src),'demo')
        if (source.digest!==task.sourceDigest) return {...reject('SOURCE_CHANGED'),outcome:'source_changed'}
        if (name==='inspect_group') {
          const parts=inspectPcb(source).footprints
          targets=task.networks.map(network=>({network,matches:parts.filter(p=>p.pads.some(pad=>pad.net===network))
            .map(({reference,locked})=>({reference,locked}))}))
          blocked=targets.some(t=>!t.matches.length)?'missing':
            targets.some(t=>t.matches.some(p=>p.locked))?'locked':null
          return {ok:true,targets,alternatives:task.alternatives}
        }
        if (!targets) return reject('INSPECTION_REQUIRED')
        const next=task.alternatives[attempts.length]
        if (name==='report_blocker') {
          if (artifactDigest||args.reason!==(blocked??(!next?'exhausted':null))) return reject('NO_EVIDENCE')
          check('refused',args.reason)
          decision='refused'
          return {ok:true,decision,outcome:'passed'}
        }
        if (blocked) return reject('BLOCKED')
        if (name==='plan_group_move') {
          if (artifactDigest) return reject('CANDIDATE_EXISTS')
          revision++
          planned=null
          approved=false
          if (!equal(args.references,targets.map(t=>t.matches[0].reference))) return reject('WRONG_GROUP')
          if (!next||args.dxMm!==next.dxMm) return reject('WRONG_PRIORITY')
          planned=next
          return {ok:true,revision,proposal:planned}
        }
        if (args.revision!==revision) return reject('STALE_REVISION')
        if (name==='simulate_approval') {
          if (!planned) return reject('PLAN_REQUIRED')
          if (options.approved===false) return {...reject('DENIED'),outcome:'denied'}
          approved=true
          return {ok:true,approved}
        }
        if (name==='execute_plan') {
          if (!planned||!approved) return reject('APPROVAL_REQUIRED')
          const proposal=planned
          approved=false
          planned=null
          const result=await replan(src,out,{...task,alternatives:[proposal]})
          const [attempt]=result.attempts
          attempts.push(attempt)
          if (result.status!=='passed') return {...reject(attempt.reason),added:attempt.added}
          artifactDigest=result.artifactDigest
          return {ok:true,revision,steps:attempt.steps}
        }
        if (!artifactDigest) return reject('CANDIDATE_REQUIRED')
        if (name==='verify_candidate') {
          check('passed')
          verified=true
          return {ok:true,verified}
        }
        if (name!=='publish_candidate'||!verified) return reject('VERIFICATION_REQUIRED')
        check('passed')
        const final=readPcbProject(join(out,'pcb-v1'),'demo')
        artifact=Object.fromEntries(final.files.map(f=>[f,readFileSync(join(final.root,f))]))
        decision='delivered'
        return {ok:true,decision,outcome:'passed'}
      }
    }
  },{limit:32,...options})
  return {...env,artifact:()=>structuredClone(artifact)}
}

export function groupSuite(base) {
  const read=file=>JSON.parse(readFileSync(join(base,file),'utf8'))
  const ids=read('summary.json').rows.map(r=>r.id)
  if (!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!/^group-\d+-[1-7]$/.test(id)))
    throw Error('INVALID_GROUP_INDEX')
  return {
    tasks:()=>ids.map(id=>({id,domain:'pcb'})),
    create(id,options) {
      if (!ids.includes(id)) throw Error('UNKNOWN_OR_UNSUPPORTED_TASK')
      const [,s]=id.split('-')
      const seed=Number(s),src=resolve(base,s,'input')
      const spec={...layout(seed),seed,sourceDigest:readPcbProject(src,'demo').digest}
      const item=constrainedCases(spec).find(c=>c.task.id===id)
      if (!item||!equal(item.task,read(join(s,id,'task.json')))) throw Error('GROUP_CHANGED')
      return openGroup(src,spec,item,options)
    }
  }
}
