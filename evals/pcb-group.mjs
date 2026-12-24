// Offline reference executor for trusted teaching projects. No live workspace edits.
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {readPcbProject,snapshotPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {inspectPcb} from '../host/dist/src/domains/pcb/inspection.js'
import {planFootprintMove} from '../host/dist/src/domains/pcb/move-plan.js'
import {createFootprintCandidate} from '../host/dist/src/domains/pcb/move.js'
import {generateBoard} from './pcb-layout.mjs'
import {save} from './recovery-suite.mjs'

export function groupTask({parts,seed,sourceDigest}) {
  const targets=parts.filter(p=>!p.locked)
  const networks=Array.from({length:2+seed%2},(_,i)=>targets[(seed%targets.length+i)%targets.length].network)
  const dxMm=seed%2?1:-1,dyMm=1
  return {sourceDigest,networks,dxMm,dyMm,
    instruction:`分别定位连接 ${networks.join('、')} 的唯一未锁定元件。全部平移 (${dxMm}, ${dyMm}) mm，保持相对位置和其他元件不变。每步不得新增 DRC 问题。`}
}

export function select(parts,networks) {
  if (!Array.isArray(networks)||networks.length<2) throw Error('INVALID_GROUP')
  const refs=networks.map(net=>{
    const matches=parts.filter(p=>!p.locked&&p.pads.some(pad=>pad.net===net))
    if (matches.length!==1) throw Error('NON_UNIQUE_TARGET')
    return matches[0].reference
  })
  if (new Set(refs).size!==refs.length) throw Error('DUPLICATE_TARGET')
  return refs
}

export async function moveGroup(root,out,task,refs) {
  const source=readPcbProject(resolve(root),'demo')
  if (source.digest!==task.sourceDigest) throw Error('PCB_CHANGED')
  const before=inspectPcb(source).footprints
  const expected=select(before,task.networks)
  assert.deepEqual([...refs].sort(),[...expected].sort(),'WRONG_GROUP')
  const tools={cli:process.env.AMP_KICAD_CLI,python:process.env.AMP_PCB_PYTHON}
  const work=mkdtempSync(join(tmpdir(),'amp-group-'))
  const steps=[]
  let current=source
  try {
    for (const reference of refs) {
      const request={root:current.root,stem:'demo',outputRoot:work,version:steps.length+1,
        reference,dxMm:task.dxMm,dyMm:task.dyMm}
      const plan=planFootprintMove(request)
      const result=await createFootprintCandidate(tools,request,plan.fingerprint)
      current=readPcbProject(result.artifact.path,'demo')
      steps.push({reference,from:plan.from,to:plan.to,added:result.delta.added,digest:current.digest})
    }
    const order=(a,b)=>a.id.localeCompare(b.id)
    const translated=before.map(fp=>expected.includes(fp.reference)?
      {...fp,xMm:fp.xMm+task.dxMm,yMm:fp.yMm+task.dyMm}:fp)
    assert.deepEqual(inspectPcb(current).footprints.sort(order),translated.sort(order),'GROUP_DRIFT')
    if (readPcbProject(resolve(root),'demo').digest!==task.sourceDigest) throw Error('PCB_CHANGED')
    const artifact=snapshotPcbProject(current,resolve(out),1)
    return {steps,artifactDigest:artifact.digest}
  } finally {rmSync(work,{recursive:true,force:true})}
}

if (import.meta.main) {
  const [out,first,count]=process.argv.slice(2)
  if (!Number.isSafeInteger(Number(count))||Number(count)<1) throw Error('Usage: pcb-group.mjs NEW_DIR FIRST COUNT')
  mkdirSync(out)
  for (let i=0;i<Number(count);i++) {
    const seed=Number(first)+i,dir=join(out,String(seed)),root=join(dir,'input')
    mkdirSync(dir)
    const spec=generateBoard(root,seed),task=groupTask(spec)
    save(join(dir,'task.json'),task)
    const refs=task.networks.map(net=>spec.parts.find(p=>p.network===net).reference)
    save(join(dir,'reference.json'),await moveGroup(root,join(dir,'candidate'),task,refs))
  }
}
