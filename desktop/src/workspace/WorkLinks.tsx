import { createContext,useContext,useEffect,useState } from 'react'
import type { ArtifactDetail,ArtifactView } from '../../shared/task-types'
import type { Mode } from '../../shared/workspace-view'
import { useSnapshotText } from './useSnapshotText'

export interface Links {
  workspace:string
  linked:(taskId:string)=>boolean
  mode:Mode
  switchTo:(mode:Mode)=>void
  open:(taskId:string,artifactId?:string)=>void
  locate:(id:string)=>void
  insert:(text:string,plan?:boolean)=>void
}
export const WorkLinks=createContext<Links|null>(null)
export function useLinks() {
  const links=useContext(WorkLinks)
  if(!links) throw new Error('Missing workspace context')
  return links
}

export function VersionLines({workspace,entry}:{workspace:string;entry:ArtifactView}) {
  const links=useLinks()
  const [detail,set]=useState<ArtifactDetail|null>()
  const [start,from]=useState(1)
  const [end,to]=useState(1)
  useEffect(()=>{
    let active=true
    window.amp.getArtifact(workspace,entry.id).then(r=>{
      if (active) set(r && r.id===entry.id && r.taskId===entry.taskId && r.actualId===entry.actualId?r:null)
    }).catch(()=>{if(active) set(null)})
    return ()=>{active=false}
  },[workspace,entry])
  const decoded=useSnapshotText('',detail?.actual.base64)
  if (detail===null || decoded===null) return <small role="alert">该版本不可读，未切换至其他版本。</small>
  if (!decoded) return <small>读取历史版本…</small>
  const lines=decoded.after.split(/\r?\n/)
  const invalid=!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start||end>lines.length||end-start>=100
  const quote=invalid?'':lines.slice(start-1,end).map((line,i)=>(i+start)+' │ '+line).join('\n')
  return <div className="line-review">
    <small>版本 {entry.version} · 共 {lines.length} 行 · 最多引用 100 行</small>
    <div className="row">
      <input type="number" aria-label="起始行" min={1} max={lines.length} value={start} onChange={e=>from(Number(e.target.value))}/>
      至<input type="number" aria-label="结束行" min={1} max={lines.length} value={end} onChange={e=>to(Number(e.target.value))}/>
    </div>
    {invalid?<p role="alert">请核对行区间</p>:<pre>{quote}</pre>}
    <button disabled={invalid || !quote} onClick={()=>links.insert(
      '历史成果 '+entry.target+' · V'+entry.version+' · L'+start+'–'+end+' · '+entry.id+' · '+entry.actualId+'\n'+quote+'\n反馈：'
    )}>引用到草稿</button>
    <button onClick={()=>links.open(entry.taskId,entry.id)}>在工作台查看此版本</button>
  </div>
}

// Text imported from a user-editable draft is just a locator. Resolve the exact
// artifact under the active workspace and verify its identity before opening.
export function QuotedVersion({text}:{text:string}) {
  const links=useLinks()
  const [entry,set]=useState<ArtifactDetail>()
  const [error,fail]=useState('')
  const [newer,warn]=useState(false)
  const decoded=useSnapshotText('',entry?.actual.base64)
  const match=/^历史成果 (.+) · V(\d+) · L(\d+)–(\d+) · ([a-f0-9-]{36}) · ([a-f0-9]{64})$/m.exec(text)
  if (!match) return null
  const [,path,version,first,last,id,digest]=match
  const start=Number(first),end=Number(last)
  if (!id || start<1 || end<start || end-start>=100) return null
  async function resolveVersion(key:string) {
    try {
      const artifact=await window.amp.getArtifact(links.workspace,key)
      if (!artifact || artifact.id!==key || artifact.target!==path || artifact.actualId!==digest ||
          artifact.version!==Number(version) || !links.linked(artifact.taskId)) throw new Error()
      const versions=await window.amp.listArtifacts(links.workspace,artifact.taskId)
      warn(versions.some(a=>a.target===path && a.version>artifact.version))
      set(artifact)
      fail('')
    } catch {fail('无法核实该版本，引用仍保留在原消息。')}
  }
  const lines=decoded?.after.split(/\r?\n/)
  return <div className="line-review">
    <button onClick={()=>void resolveVersion(id)}>查看引用原文 · V{version}</button>
    {error && <small role="alert">{error}</small>}
    {entry && (decoded===null || (lines && lines.length<end)) && <small>原行区间不可用，请重新定位。</small>}
    {entry && lines && lines.length>=end && <>
      {newer && <p role="status">已有新版。当前引用仍指向原版，请重新定位新版行号。</p>}
      <pre>{lines.slice(start-1,end).join('\n')}</pre>
      <button onClick={()=>links.open(entry.taskId,entry.id)}>在工作台定位原版</button>
    </>}
  </div>
}
