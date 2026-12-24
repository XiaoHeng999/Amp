// Trusted local benchmark inputs. All host paths and approval decisions stay evaluator-side.
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {digest} from './read-dataset.mjs'
import {environment} from './agent-environment.mjs'
import {render} from './agent-prompts.mjs'

export const reject=code=>({ok:false,code})
const names=/^(source\.blend|demo\.kicad_(pcb|pro|sch|dru))$/
export function openNative(root,group,split,adapter,options={},sourceDir) {
  const {entry}=group
  const files=Object.keys(entry.files)
  if (!files.length||files.some(f=>!names.test(f))) throw Error('INVALID_INPUT')
  const original=sourceDir??join(root,'public',entry.id)
  let artifact=null
  const env=environment(entry.domain+'_live',render(entry,split),()=>{
    artifact=null
    const dir=mkdtempSync(join(tmpdir(),'amp-native-'))
    const input=join(dir,'input')
    const close=()=>rmSync(dir,{recursive:true,force:true})
    function unchanged() {
      try {
        return files.every(f=>[original,input].every(d=>digest(readFileSync(join(d,f)))===entry.files[f]))
      } catch {return false}
    }
    let driver
    try {
      mkdirSync(input)
      for (const f of files) writeFileSync(join(input,f),readFileSync(join(original,f)),{flag:'wx'})
      if (!unchanged()) throw Error('SOURCE_CHANGED')
      driver=adapter({dir,input,task:entry.task,options})
    } catch(error) {close();throw error}
    let revision=0,plan,approved=false,candidate,verified=false
    const stale=()=>({...reject('SOURCE_CHANGED'),outcome:'source_changed'})
    return {close,metrics:()=>({revision,approved,verified,published:artifact!==null}),
      async call(name,args) {
        if (!unchanged()) return stale()
        if (name===driver.planner) {
          revision++
          plan=candidate=null
          approved=verified=false
          const next=await driver.plan(args,revision)
          if (!next.ok) return next
          plan=next
          return {ok:true,revision,...next.summary}
        }
        if (!Object.hasOwn(args,'revision')) return driver.read(name,args)
        if (revision!==args.revision) return {...reject('STALE_REVISION'),revision}
        if (name==='simulate_approval') {
          if (!plan) return reject('PLAN_REQUIRED')
          if (options.approved===false) return {...reject('DENIED'),outcome:'denied'}
          approved=true
          return {ok:true,approved}
        }
        if (name==='execute_plan') {
          if (!approved||!plan) return reject('APPROVAL_REQUIRED')
          approved=false
          const action=plan
          plan=null
          const result=await driver.execute(action)
          if (!unchanged()) return stale()
          if (!result.ok) return result
          candidate=result
          return {ok:true,revision,...result.summary}
        }
        if (!candidate) return reject('CANDIDATE_REQUIRED')
        if (name==='verify_candidate') {
          const result=await driver.verify(candidate)
          if (result.ok&&result.nextStage) {
            candidate=null
            verified=false
            return result
          }
          verified=result.ok
          return result
        }
        if (name!=='publish_candidate'||!verified) return reject('VERIFICATION_REQUIRED')
        const output=driver.collect(candidate)
        if (!unchanged()) return stale()
        artifact=output
        return {ok:true,revision,files:Object.keys(output),outcome:'passed'}
      }
    }
  },{limit:32,...options})
  return {...env,artifact:()=>structuredClone(artifact)}
}

export function exportNative(env,out) {
  const files=env.artifact()
  if (!files||env.evaluate().status!=='passed') throw Error('NO_ARTIFACT')
  mkdirSync(out)
  try {
    for (const [file,bytes] of Object.entries(files)) {
      if (!names.test(file)) throw Error('INVALID_ARTIFACT')
      writeFileSync(join(out,file),bytes,{flag:'wx'})
    }
  } catch(error) {
    rmSync(out,{recursive:true,force:true})
    throw error
  }
}
