import {createHash} from 'node:crypto'
import {closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync} from 'node:fs'
import {dirname, join, posix} from 'node:path'
import {projectPath,validPath} from '../../conversations/project.js'
import {writeWorkspaceFile} from '../../tools/file-tools.js'
import {modelReferences} from './inspection.js'

interface Entry {
  path:string
  kind:'required'|'optional'|'model'
  status:'present'|'missing'|'external'
  digest?:string
}
export interface PcbProject {
  root:string; stem:string; board:string; files:string[]; manifest:Entry[]; digest:string
}
export interface PcbSnapshot {
  path:string; version:number; digest:string; files:string[]; manifest:Entry[]
}

const digest=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex')

function read(root:string,path:string,budget:{left:number}) {
  const file=projectPath(root,path)
  const info=lstatSync(file,{throwIfNoEntry:false})
  if (!info) return undefined
  if (!info.isFile() || info.size>32*1024*1024 || (budget.left-=info.size)<0) throw new Error('INVALID_PCB_FILE')
  const fd=openSync(file,'r')
  try {
    const opened=fstatSync(fd)
    if (opened.dev!==info.dev || opened.ino!==info.ino || opened.nlink!==1 ||
        opened.size!==info.size) throw new Error('PCB_CHANGED')
    const bytes=readFileSync(fd)
    const final=lstatSync(projectPath(root,path))
    if (final.dev!==opened.dev || final.ino!==opened.ino || final.mtimeMs!==opened.mtimeMs ||
        bytes.length!==info.size) throw new Error('PCB_CHANGED')
    return bytes
  } finally {closeSync(fd)}
}

export function readPcbProject(root:string,stem:string):PcbProject {
  if (!validPath(stem) || stem.includes('/')) throw new Error('INVALID_PCB_PROJECT')
  const budget={left:128*1024*1024}
  const files:string[]=[],manifest:Entry[]=[]
  function include(path:string,kind:Entry['kind']) {
    const bytes=read(root,path,budget)
    if (!bytes) {
      if (kind==='required') throw new Error('PCB_PROJECT_INCOMPLETE')
      manifest.push({path,kind,status:'missing'})
    } else {
      files.push(path)
      manifest.push({path,kind,status:'present',digest:digest(bytes)})
    }
    return bytes
  }
  const board=new TextDecoder('utf8',{fatal:true}).decode(include(stem+'.kicad_pcb','required'))
  include(stem+'.kicad_pro','required')
  for (const name of [stem+'.kicad_sch',stem+'.kicad_dru','fp-lib-table','sym-lib-table']) include(name,'optional')
  const refs=new Set(modelReferences(board).map(ref=>ref.replaceAll('\\','/').replace(/^\$\{KIPRJMOD\}\//,'').replace(/^\.\//,'')))
  if (refs.size>512) throw new Error('PCB_MODEL_LIMIT')
  for (const path of [...refs].sort()) {
    if (!path.includes('$') && validPath(path) && /\.(step|stp|wrl|vrml)$/i.test(path)) include(path,'model')
    else manifest.push({path,kind:'model',status:'external'})
  }
  return {root,stem,board,files,manifest,digest:digest(JSON.stringify(manifest))}
}

export function snapshotPcbProject(project:PcbProject,outputRoot:string,version:number):PcbSnapshot {
  if (!Number.isSafeInteger(version)||version<1) throw new Error('INVALID_PCB_VERSION')
  const current=readPcbProject(project.root,project.stem)
  if (current.digest!==project.digest) throw new Error('PCB_CHANGED')
  if (JSON.stringify(current.files)!==JSON.stringify(project.files)) throw new Error('INVALID_TARGET')
  const path=join(outputRoot,'pcb-v'+version)
  mkdirSync(outputRoot,{recursive:true})
  mkdirSync(path)
  try {
    const budget={left:128*1024*1024}
    for (const file of current.files) {
      const bytes=read(current.root,file,budget)
      if (!bytes) throw new Error('PCB_CHANGED')
      mkdirSync(dirname(join(path,file)),{recursive:true})
      writeWorkspaceFile(path,file,bytes,true)
    }
    if (readPcbProject(path,project.stem).digest!==current.digest ||
        readPcbProject(current.root,project.stem).digest!==current.digest) throw new Error('PCB_CHANGED')
    return {path,version,digest:current.digest,files:current.files,manifest:current.manifest}
  } catch(error) {
    rmSync(path,{recursive:true,force:true})
    throw error
  }
}

export function assertSnapshot(snapshot:PcbSnapshot) {
  const board=snapshot.files.find(file=>file.endsWith('.kicad_pcb'))
  if (!board) throw new Error('PCB_BOARD_MISSING')
  const current=readPcbProject(snapshot.path,posix.basename(board,'.kicad_pcb'))
  if (current.digest!==snapshot.digest || JSON.stringify(current.files)!==JSON.stringify(snapshot.files)) {
    throw new Error('STALE_PCB_SNAPSHOT')
  }
  return current.board
}
