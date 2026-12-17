import {useState} from 'react'
import type {Message,Turn,BranchChange} from '../../../contracts/conversation'
import type {Snapshot} from '../session/useConversation'

export interface Selection {message:Message;turn:Turn}
export function History({workspace,snapshot,selected,close,reload,locked}:{
  workspace:string;snapshot:Snapshot;selected:Selection|undefined;close:()=>void;reload:()=>void;locked:boolean
}) {
  const [pending,setPending]=useState(false)
  const [error,warn]=useState('')
  const c=snapshot.conversation
  const branches=snapshot.branches??[]
  async function change(op:BranchChange['op'],target:string) {
    setPending(true);warn('')
    try {
      await window.amp.conversation(workspace,{version:1,command:'branch.change',conversationId:c.id,branchId:c.branchId,
        requestId:crypto.randomUUID(),revision:c.revision,op,target})
      close()
    } catch {warn('分支状态已变化，请核对最新记录。')}
    finally {setPending(false);reload()}
  }
  const disabled=locked||pending
  if(!selected && branches.length<2 && !error) return null
  return <section className="chat-history" aria-label="对话历史">
    <div className="row">
      {branches.length>1 && <select disabled={disabled} aria-label="切换对话分支" value={c.branchId}
        onChange={e=>void change('switch',e.target.value)}>
        {branches.map((b,i)=><option key={b.id} value={b.id}>{i===0?'原始对话':'分支 '+i+' · 来自 '+(branches.findIndex(p=>p.id===b.parent)||'原始对话')}</option>)}
      </select>}
      <small>共用项目文件 · 切换和回退不会还原磁盘</small>
    </div>
    {selected && <div className="row">
      <strong>只读回看</strong>
      <button disabled={disabled} onClick={()=>void change('fork',selected.message.id)}>从这里继续</button>
      <button disabled={pending} onClick={close}>返回当前进度</button>
    </div>}
    {error && <small role="alert">{error}</small>}
  </section>
}
