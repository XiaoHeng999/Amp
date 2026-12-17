import {useState} from 'react'
import type {Message,Turn,BranchChange,Submit,HistoryAction} from '../../../contracts/conversation'
import type {Snapshot} from '../session/useConversation'

export interface Selection {message:Message;turn:Turn}
export function History({focus,submit,available,workspace,snapshot,selected,close,reload,locked}:{
  focus:(branchId:string,messageId?:string)=>void
  submit:(request:Submit)=>Promise<void>;available:boolean
  workspace:string;snapshot:Snapshot;selected:Selection|undefined;close:()=>void;reload:()=>void;locked:boolean
}) {
  const [pending,setPending]=useState(false)
  const [error,warn]=useState('')
  const c=snapshot.conversation
  const [editing,edit]=useState(false)
  const [text,update]=useState(()=>selected?.message.parts.map(p=>p.kind==='text'?p.text:'').join('')??'')
  function send(op:HistoryAction['op'],body:string) {
    if(!selected||!body.trim()) return
    void submit({version:1,command:'turn.submit',intent:op==='retry'||op==='regenerate'?selected.turn.intent:'chat',requestId:crypto.randomUUID(),
      conversationId:c.id,branchId:c.branchId,revision:c.revision,expectedHead:c.headMessageId,
      history:{op,messageId:selected.message.id},parts:[{kind:'text',text:body}]})
  }
  const branches=snapshot.branches??[]
  const operations:Record<string,string>={edit:'编辑',regenerate:'重生成',fork:'从此继续',continue:'续写',retry:'重试'}
  const label=(i:number)=>i===0?'原始对话':'分支 '+i
  async function change(op:BranchChange['op'],target:string,messageId?:string) {
    focus(target,messageId)
    setPending(true);warn('')
    try {
      await window.amp.conversation(workspace,{version:1,command:'branch.change',conversationId:c.id,branchId:c.branchId,
        requestId:crypto.randomUUID(),revision:c.revision,op,target})
      close()
    } catch {focus(target);warn('分支状态已变化，请核对最新记录。')}
    finally {setPending(false);reload()}
  }
  const deliveries=snapshot.deliveries??[]
  const changes=deliveries.filter(d=>d.original!==d.digest||d.version!==d.previous)
  const disabled=locked||pending
  if(!selected && branches.length<2 && !error) return null
  return <section className="chat-history" aria-label="对话历史">
    <div className="row">
      {branches.length>1 && <select disabled={disabled} aria-label="切换对话分支" value={c.branchId}
        onChange={e=>void change('switch',e.target.value)}>
        {branches.map((b,i)=><option key={b.id} value={b.id}>{label(i)}{b.parent?' · '+operations[b.operation]:''}</option>)}
      </select>}
      <small>共用项目文件 · 切换和回退不会还原磁盘</small>
    </div>
    {branches.length>1 && <details>
      <summary>分支路径 · {branches.length}</summary>
      <div className="branch-paths">
        {branches.map((b,i)=>{
          const parent=branches.findIndex(p=>p.id===b.parent)
          return <button key={b.id} disabled={disabled||b.id===c.branchId} aria-current={b.id===c.branchId?'page':undefined}
            onClick={()=>void change('switch',b.id)}>
            {parent>=0?label(parent)+' → ':''}{label(i)}{parent>=0?' · '+operations[b.operation]:''}
            {b.id===c.branchId?'（当前）':''}
          </button>
        })}
      </div>
    </details>}
    {deliveries.length>0 && <details>
      <summary>{changes.length?'分支基线后有 '+changes.length+' 份成果变化':'查看分支来源成果'}</summary>
      <small>仅比较 Amp 交付记录，外部修改需另行核对。版本号按任务计算。</small>
      {deliveries.map(d=><div key={d.path}>
        <b>{d.path}</b> · {d.previous===null?'基线无记录':d.previous===0?'已移除':'V'+d.previous+' '+d.original?.slice(0,8)} → {d.version===0?'已移除':'V'+d.version+' '+d.digest.slice(0,8)}
      </div>)}
    </details>}
    {editing && <div className="stack">
      <textarea aria-label="编辑历史问题" rows={3} maxLength={10000} value={text} onChange={e=>update(e.target.value)}/>
      <small>作为普通聊天另开分支，仅发送文本。原消息、任务和审批保留。</small>
      <div className="row">
        <button disabled={disabled||!available||!text.trim()} onClick={()=>send('edit',text)}>编辑并重发</button>
        <button disabled={disabled} onClick={()=>edit(false)}>取消编辑</button>
      </div>
    </div>}
    {selected && !editing && <div className="row">
      <strong>只读回看</strong>
      {selected.message.role==='assistant' && selected.turn.status==='done' &&
        <button disabled={disabled||!available} title="产生一次新的只读请求，不会执行文件写入" onClick={()=>send('regenerate','重新生成')}>重新生成{selected.turn.intent!=='chat'?'（重新读取原路径）':''}</button>}
      {selected.turn.status==='failed' && selected.message.role==='assistant' &&
        <button disabled={disabled||!available} onClick={()=>send('retry','重试本轮')}>重试本轮{selected.turn.intent!=='chat'?'（重新读取原路径）':''}</button>}
      {selected.message.state==='partial' && text.trim() &&
        <button disabled={disabled||!available} title="发起新请求，仅携带历史和已有片段" onClick={()=>send('continue','接着上一段未完成的回答继续，不要重复已有内容。')}>继续生成</button>}
      {selected.message.candidates?.map((item,i)=><button key={item.id} disabled={disabled||item.id===selected.message.id}
        aria-pressed={item.id===selected.message.id} onClick={()=>void change('switch',item.branchId,item.id)}>
        候选 {i+1} · {item.tokens===null?'用量未知':item.tokens+' tokens'}</button>)}
      {selected.message.role==='user' && <button disabled={disabled} onClick={()=>edit(true)}>编辑历史消息</button>}
      <button disabled={disabled} onClick={()=>void change('fork',selected.message.id)}>从这里继续</button>
      <button disabled={pending} onClick={close}>返回当前进度</button>
    </div>}
    {error && <small role="alert">{error}</small>}
  </section>
}
