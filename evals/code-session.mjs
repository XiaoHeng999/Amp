import {isDeepStrictEqual} from 'node:util'
import {mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {environment} from './agent-environment.mjs'
import {render} from './agent-prompts.mjs'
import {designRepo,projectFiles} from './repo-recovery.mjs'
import {canonicalProject,testProject} from './code-fixture.mjs'

const error=code=>({ok:false,code})
export function openCode(root,group,split,options={}) {
  const {entry,seed}=group
  if (entry.domain!=='code'||entry.task.id!=='repo-'+seed) throw Error('UNSUPPORTED_TASK')
  const design=designRepo(seed)
  function source() {
    const files={}
    for (const file of projectFiles) {
      const bytes=readFileSync(join(root,'public',entry.id,file))
      if (digest(bytes)!==entry.files[file]) throw Error('SOURCE_CHANGED')
      files[file]=bytes.toString()
    }
    if (!isDeepStrictEqual(files,design.broken)||digest(JSON.stringify(files))!==entry.task.sourceDigest) {
      throw Error('SOURCE_CHANGED')
    }
    return files
  }
  let artifact
  const env=environment('code_live',render(entry,split),()=>{
    artifact=null
    const original=source()
    let files={...original},revision=0,baseline=false,passedRevision=null,active=null
    const seen=new Set()
    const extra=Array.from({length:31},(_,i)=>i-4).filter(n=>!design.values.includes(n))
    function change(file,text) {
      if (text===files[file]) return error('NO_CHANGE')
      const updated={...files,[file]:text}
      try {files=canonicalProject(updated,design)}
      catch {return error('UNSUPPORTED_PATCH')}
      active=text===original[file]?null:file
      passedRevision=null
      revision++
      return {ok:true,revision,changedFile:active}
    }
    return {
      metrics:()=>({revision,baseline,passedRevision,filesRead:seen.size,published:artifact!==null}),
      call(name,args) {
        if (name==='read_project') {
          for (const file of args.files) seen.add(file)
          return {ok:true,revision,files:Object.fromEntries(args.files.map(file=>[file,files[file]]))}
        }
        if (name==='run_tests'||name==='probe_inputs') {
          const rows=testProject(files,design,name==='run_tests'?design.values:args.values)
          const passed=rows.every(r=>r.passed)
          if (name==='run_tests') {
            if (!active&&!passed) baseline=true
            passedRevision=passed?revision:null
          }
          return {ok:true,revision,passed,rows}
        }
        if (args.revision!==revision) return {...error('STALE_REVISION'),revision}
        if (!baseline) return error('BASELINE_REQUIRED')
        if (name==='publish_project') {
          if (!active||passedRevision!==revision) return error('RETEST_REQUIRED')
          try {source()} catch {return {...error('SOURCE_CHANGED'),outcome:'source_changed'}}
          if (!testProject(files,design,extra).every(r=>r.passed)) return error('REGRESSION')
          artifact={...files}
          return {ok:true,revision,changedFile:active,artifactDigest:digest(JSON.stringify(files)),outcome:'passed'}
        }
        const {file,before,after}=args
        if (!seen.has(file)) return error('READ_REQUIRED')
        if (active&&active!==file) return error('RESTORE_FIRST')
        if (name==='restore_module') return change(file,original[file])
        if (name!=='patch_module') return error('UNKNOWN_TOOL')
        const lines=files[file].split('\n')
        if (lines.filter(line=>line===before).length!==1) return error('LINE_MISMATCH')
        lines[lines.indexOf(before)]=after
        return change(file,lines.join('\n'))
      }
    }
  },{limit:24,...options})
  return {...env,artifact:()=>structuredClone(artifact)}
}

export function exportCode(env,out) {
  const files=env.artifact()
  if (!files||env.evaluate().status!=='passed') throw Error('NO_ARTIFACT')
  mkdirSync(out)
  try {
    for (const file of projectFiles) writeFileSync(join(out,file),files[file],{flag:'wx'})
  } catch(error) {
    rmSync(out,{recursive:true,force:true})
    throw error
  }
}
