import { useEffect, useRef, useState } from 'react'
import type { Conversation, ConversationResult, Submit } from '../../../contracts/conversation'
import { storage } from './preferences'
import '../styles/chat.css'

type Snapshot = Extract<ConversationResult,{kind:'snapshot'}>

type Scope = {workspace:string;taskId:string}

export function Chat({workspace,taskId}:Scope) {
  const [open,setOpen] = useState(false)
  return <div className="row">
    <button onClick={()=>setOpen(true)} aria-haspopup="dialog">打开对话</button>
    {open && <ChatDialog workspace={workspace} taskId={taskId} close={()=>setOpen(false)} />}
  </div>
}

function ChatDialog({workspace,taskId,close}:Scope & {close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [list,setList] = useState<Conversation[]>([])
  const [model,setModel] = useState<string>()
  const [id,select] = useState('')
  const [creating,setCreating] = useState(false)
  const [error,setError] = useState('')
  const recent = 'amp.chat.recent.'+workspace
  useEffect(()=>{
    const node = dialog.current
    node?.showModal()
    let active = true
    Promise.all([window.amp.conversation(workspace,{version:1,command:'conversation.models'}),
      window.amp.conversation(workspace,{version:1,command:'conversation.list'})]).then(([models,result])=>{
      if (!active || models.kind!=='models' || result.kind!=='list') return
      setModel(models.models[0]?.model ?? '')
      setList(result.conversations)
      select(result.conversations.find(c=>c.id===storage.getItem(recent))?.id ?? result.conversations[0]?.id ?? '')
    }).catch(()=>{if(active) setError('无法加载对话，请关闭后重试。')})
    return ()=>{active=false;node?.close()}
  },[workspace,recent])
  const choose = (value:string)=>{select(value);storage.setItem(recent,value)}
  async function create(link=false) {
    setCreating(true)
    setError('')
    try {
      const result = await window.amp.conversation(workspace,link ?
        {version:1,command:'conversation.continue',taskId,requestId:crypto.randomUUID()} :
        {version:1,command:'conversation.create',
        title:'对话 '+new Date().toLocaleString(),requestId:crypto.randomUUID()})
      if (result.kind==='created') {
        setList(old=>[result.conversation,...old.filter(c=>c.id!==result.conversation.id)])
        choose(result.conversation.id)
      }
    } catch { setError('未能新建对话，请重新打开核实。') }
    finally {setCreating(false)}
  }
  return <dialog className="chat" aria-label="项目对话" ref={dialog} onCancel={close}>
    <div className="row"><h2>项目对话</h2>
      {!!list.length && <select aria-label="切换对话" value={id} onChange={e=>choose(e.target.value)}>
        {list.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select>}
      <button onClick={()=>void create()} disabled={model===undefined || creating}>新建对话</button>
      {taskId && <button onClick={()=>void create(true)} disabled={model===undefined || creating}>关联当前任务</button>}
      <button className="quiet" onClick={close}>关闭对话</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {model!==undefined && <small>{model ? model+' · 纯文字问答，不执行文件操作' :
      '未配置模型，可查看历史并保留草稿。请设置 AMP_DESKTOP_LIVE=deepseek 和 DEEPSEEK_API_KEY 后重启。'}</small>}
    {id ? <Thread key={id} workspace={workspace} id={id} available={!!model}/> :
      <p>{model===undefined?'正在连接…':'新建对话，写下你的第一个问题。'}</p>}
  </dialog>
}

function Thread({workspace,id,available}:{workspace:string;id:string;available:boolean}) {
  const key = 'amp.chat.draft.'+JSON.stringify([workspace,id])
  const [text,setText] = useState(()=>storage.getItem(key) ?? '')
  const [snapshot,setSnapshot] = useState<Snapshot>()
  const [epoch,reload] = useState(0)
  const [error,setError] = useState('')
  const [sending,setSending] = useState(false)
  const pending = useRef<Submit|null>(null)
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useEffect(()=>{
    let active = true
    let timer:number|undefined
    async function refresh() {
      try {
        const result = await window.amp.conversation(workspace,{version:1,command:'conversation.snapshot',conversationId:id,before:null,limit:100})
        if (!active || result.kind!=='snapshot') return
        setSnapshot(result)
        if (result.turns.some(t=>t.status==='running'||t.status==='queued')) timer=window.setTimeout(()=>void refresh(),300)
      } catch {if(active) setError('读取失败，请重新加载。')}
    }
    void refresh()
    return ()=>{active=false;window.clearTimeout(timer)}
  },[workspace,id,epoch])
  useEffect(()=>{
    if (follow.current && log.current) log.current.scrollTop=log.current.scrollHeight
  },[snapshot])
  const turn = snapshot?.turns.at(-1)
  const busy = turn?.status==='running'||turn?.status==='queued'
  const [selection,setSelection] = useState<Submit['replyTo']>()
  const reply = turn?.question && selection?.questionId===turn.id ? selection : undefined
  const disabled = !available || !snapshot || sending || busy || !text.trim() || !!error || (!!turn?.question && !reply)
  async function send() {
    if (!snapshot || disabled || pending.current) return
    const c = snapshot.conversation
    const request:Submit = {version:1,command:'turn.submit',requestId:crypto.randomUUID(),conversationId:id,
      branchId:c.branchId,expectedHead:c.headMessageId,revision:c.revision,intent:'chat',...(reply ? {replyTo:reply} : {}),parts:[{kind:'text',text}]}
    pending.current=request
    setSending(true)
    try {
      const result = await window.amp.conversation(workspace,request)
      if (result.kind!=='accepted') throw new Error()
      if (storage.getItem(key)===text) storage.setItem(key,'')
      setText('')
      follow.current=true
      setSnapshot(undefined)
    } catch {setError('发送未确认，草稿已保留。请刷新记录核实后再发送。')}
    finally {pending.current=null;setSending(false);reload(n=>n+1)}
  }
  return <>
    <div className="chat-log stack" ref={log} onScroll={e=>{
      const el=e.currentTarget
      follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<40
    }}>
      {snapshot?.hasMore && <small>仅展示最近 100 条消息</small>}
      {snapshot?.messages.map(m=><article key={m.id} data-role={m.role}>
        <small>{m.role==='user'?'你':'Amp'}{m.state==='partial'?' · 回复未完成':''}</small>
        <p>{m.parts.map(p=>p.kind==='text'?p.text:'['+p.originalKind+']').join('')}</p>
      </article>)}
    </div>
    {busy && <small role="status">正在回答…</small>}
    {turn?.status==='interrupted' && <p role="status">上次对话中断，未自动重发。</p>}
    {turn?.status==='failed' && <p role="alert">回答失败，{turn.outcome}</p>}
    {turn?.question && <fieldset className="stack">
      <legend>请选择要引用的成果，仅发送路径、版本和摘要</legend>
      {turn.question.options.map(o=><label key={o.artifactId}>
        <input type="radio" name="artifact" checked={reply?.artifactId===o.artifactId}
          onChange={()=>setSelection({questionId:turn.id,artifactId:o.artifactId})} />
        {o.path} · 版本 {o.version} · {o.digest.slice(0,12)}
      </label>)}
      <small>选好后输入追问并发送。</small>
    </fieldset>}
    {error && <p role="alert">{error}<button onClick={()=>{setError('');setSnapshot(undefined);reload(n=>n+1)}}>刷新记录</button></p>}
    <textarea aria-label="对话输入" rows={3} maxLength={10000} placeholder="输入消息，Ctrl + Enter 发送"
      readOnly={sending} value={text} onChange={e=>{setText(e.target.value);storage.setItem(key,e.target.value)}}
      onKeyDown={e=>{if(e.key==='Enter' && e.ctrlKey && !e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
    <div className="row"><small>草稿保存在本机</small><button className="primary" disabled={disabled} onClick={()=>void send()}>发送消息</button></div>
  </>
}
