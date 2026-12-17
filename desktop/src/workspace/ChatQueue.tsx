import {useState} from 'react'
import type {QueueChange} from '../../../contracts/conversation'
import type {Snapshot} from '../session/useConversation'

export function ChatQueue({workspace,snapshot,reload,draft}:{draft:(text:string)=>void;workspace:string;snapshot:Snapshot;reload:()=>void}) {
  const [edit,setEdit]=useState<{id:string;text:string}>()
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const rows=snapshot.turns.filter(t=>t.queue)
  async function change(turnId:string,op:QueueChange['op']) {
    setPending(true)
    setError('')
    try {
      await window.amp.conversation(workspace,{version:1,command:'queue.change',conversationId:snapshot.conversation.id,
        revision:snapshot.conversation.revision,turnId,op,...(op==='edit'?{text:edit?.text??''}:{})})
      if(edit?.id===turnId)setEdit(undefined)
    } catch {setError('队列已变化或操作未确认，请核对后重试。')}
    finally {setPending(false);reload()}
  }
  if (!rows.length && !error && !edit) return null
  return <section aria-label="消息队列" className="chat-queue">
    {error && <p role="alert">{error}</p>}
    {edit && <div className="row">
      <textarea aria-label="编辑排队消息" maxLength={10000} value={edit.text} onChange={e=>setEdit({...edit,text:e.target.value})}/>
      <button disabled={pending||!edit.text.trim()||!rows.some(r=>r.id===edit.id)} onClick={()=>void change(edit.id,'edit')}>保存编辑</button>
      <button onClick={()=>setEdit(undefined)}>关闭编辑</button>
    </div>}
    {rows.map(({id,queue},i)=>{
      const text=snapshot.messages.find(m=>m.turnId===id)?.parts.map(p=>p.kind==='text'?p.text:'').join('')||'候选回答'
      const action=(op:QueueChange['op'],label:string)=><button disabled={pending} className="quiet" onClick={()=>void change(id,op)}>{label}</button>
      const canMove=(j:number)=>queue?.movable&&!queue.hold&&rows[j]?.queue?.movable&&!rows[j]?.queue?.hold
      return <div className="row" key={id}>
        <small>{queue?.hold?'已暂停':'排队 '+String(i+1)}</small>
        <span title={text}>{text}</span>
        {queue?.movable && <button className="quiet" disabled={pending||!!edit} onClick={()=>setEdit({id,text})}>编辑</button>}
        {canMove(i-1)&&action('up','前移')}
        {canMove(i+1)&&action('down','后移')}
        {queue?.hold && queue.hold!=='paused'?<>
          <small>{queue.hold==='returned'?'已切回原分支':queue.hold==='archive'?'从归档恢复':queue.hold==='proposal'?'提案已变化':queue.hold==='branch'?'原分支已变化':'前序未完成'}</small>
          <button className="quiet" onClick={()=>draft(text)}>复制到草稿</button>
          {i===0 && queue.hold!=='branch' && action('confirm','按当前上下文继续')}
        </>:queue?.hold?action('resume','恢复'):action('pause','暂停')}
        {action('withdraw','撤回')}
      </div>
    })}
  </section>
}
