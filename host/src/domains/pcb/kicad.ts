import {mkdtemp,readFile,rm,lstat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runProcess} from '../process.js'
import {assertSnapshot,readPcbProject,snapshotPcbProject,type PcbProject} from './project.js'

export type CheckKind='drc'|'erc'
export interface CheckRun {
  kind:CheckKind
  status:'unavailable'|'timeout'|'not_applicable'|'tool_error'|'report_missing'|'report_invalid'|'completed'
  exitCode:number|null
  detail:string
  raw?:string
}

export async function runKiCad(binary:string,project:PcbProject,kind:CheckKind,signal?:AbortSignal,timeout=60000):Promise<CheckRun> {
  const input=project.stem+(kind==='drc'?'.kicad_pcb':'.kicad_sch')
  if (readPcbProject(project.root,project.stem).digest!==project.digest) throw new Error('PCB_CHANGED')
  if (!project.files.includes(input)) return {kind,status:'not_applicable',exitCode:null,detail:'missing '+input}
  const root=await mkdtemp(join(tmpdir(),'amp-kicad-'))
  try {
    const snapshot=snapshotPcbProject(project,root,1)
    if (kind==='erc') {
      const schematic=await readFile(join(snapshot.path,input),'utf8')
      if (/\(sheet\s/.test(schematic)) return {kind,status:'not_applicable',exitCode:null,detail:'hierarchical sheet dependencies not staged'}
    }
    const output=join(root,kind+'.json')
    const run=await runProcess(binary,[kind==='drc'?'pcb':'sch',kind,'--format','json','--units','mm',
      '--output',output,'./'+input],{cwd:snapshot.path,timeout,signal})
    signal?.throwIfAborted()
    const base={kind,exitCode:run.status,detail:(run.error?.message??run.stderr).slice(0,2048)}
    if (run.error && 'code' in run.error && run.error.code==='ENOENT') return {...base,status:'unavailable'}
    if (run.error?.message==='TIMEOUT') return {...base,status:'timeout'}
    if (run.error || run.status!==0) return {...base,status:'tool_error'}
    assertSnapshot(snapshot)
    if (readPcbProject(project.root,project.stem).digest!==project.digest) throw new Error('PCB_CHANGED')
    const stat=await lstat(output).catch((error:unknown)=>{
      if (error instanceof Error && 'code' in error && error.code==='ENOENT') return undefined
      throw error
    })
    if (!stat) return {...base,status:'report_missing'}
    if (!stat.isFile() || !stat.size || stat.size>16*1024*1024) return {...base,status:'report_invalid'}
    const raw=await readFile(output,'utf8')
    try {
      const data:unknown=JSON.parse(raw)
      if (!data || typeof data!=='object' || !('source' in data) || data.source!==input ||
          !('coordinate_units' in data) || data.coordinate_units!=='mm' ||
          !('kicad_version' in data) || typeof data.kicad_version!=='string' || !data.kicad_version ||
          !('$schema' in data) || data.$schema!=='https://schemas.kicad.org/'+kind+'.v1.json') {
        return {...base,status:'report_invalid',raw}
      }
    } catch { return {...base,status:'report_invalid',raw} }
    return {...base,status:'completed',raw}
  } finally {await rm(root,{recursive:true,force:true})}
}
