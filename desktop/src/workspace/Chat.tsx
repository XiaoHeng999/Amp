import {History,type Selection} from './History'
import {ChatQueue} from './ChatQueue'
import { WorkLinks,type Links } from './WorkLinks'
import { labels,modes,type Mode as Layout } from '../../shared/workspace-view'
import { WorkRail } from './WorkRail'
import { useWork } from '../session/useWork'
import { WorkPlan } from './WorkPlan'
import { ProjectScope,type Mode } from './ProjectScope'
import { useChatDraft, useDraftWindow } from '../session/useChatDraft'
import { ChatComposer } from './ChatComposer'
import { useChatSend } from '../session/useChatSend'
import { ChatLog, type Location } from './ChatLog'
import { useEffect, useRef, useState } from 'react'
import type { Conversation, ConversationRequest, ConversationResult, Submit } from '../../../contracts/conversation'
import { Icon } from './Icon'
import { storage } from './preferences'
import '../styles/chat.css'

import { useConversation } from '../session/useConversation'

type Scope = {workspace:string;taskId:string;layout:Layout;changeLayout:(mode:Layout)=>void;openWork:Links['open']}
type InsertRef=React.MutableRefObject<Links['insert']|null>

export function Chat({workspace,taskId,...layout}:Scope) {
  const slot=useDraftWindow()
  const [open,setOpen] = useState(()=>storage.getItem("amp.chat.start."+workspace)==="yes")
  return <div className="row">
    <button onClick={()=>setOpen(true)} aria-haspopup="dialog"><Icon name="assistant"/>打开对话</button>
    {open && slot!==undefined && <ChatDialog {...layout} slot={slot} workspace={workspace} taskId={taskId} close={()=>setOpen(false)} />}
  </div>
}

function ChatDialog({workspace,taskId,slot,close,layout,changeLayout,openWork}:Scope & {slot:number;close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const insert=useRef<Links['insert']|null>(null)
  const active=useRef('')
  const [list,setList] = useState<Conversation[]>([])
  const [model,setModel] = useState<string>()
  const [target,navigate] = useState<Location>({id:''})
  const {id}=target
  active.current=id
  const work=useWork(workspace,id,list.find(c=>c.id===id)?.branchId)
  const [revision,advance]=useState(0)
  const select=(value:string)=>navigate({id:value})
  const [back,setBack]=useState<Location[]>([])
  const [next,setNext]=useState<Location[]>([])
  const [collapsed,collapse]=useState(false)
  const [archives,showArchives]=useState(false)
  const [archived,setArchived]=useState<Conversation[]>([])
  const [hits,setHits]=useState<Extract<ConversationResult,{kind:'hits'}>['hits']>([])
  const [creating,setCreating] = useState(false)
  const [error,setError] = useState('')
  const [query,search] = useState('')
  const [editing,rename] = useState(false)
  const current = list.find(c=>c.id===id)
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
  useEffect(()=>{
    let active=true
    setHits([])
    if (!archives && !query.trim()) return
    const timer=window.setTimeout(()=>{
      window.amp.conversation(workspace,archives?{version:1,command:'conversation.list',archived:true}:
        {version:1,command:'conversation.search',text:query}).then(result=>{
        if (!active) return
        if (result.kind==='list') setArchived(result.conversations)
        if (result.kind==='hits') setHits(result.hits)
      }).catch(()=>{if (active) setError('无法查询历史，请重试。')})
    },180)
    return ()=>{active=false;window.clearTimeout(timer)}
  },[archives,query,list,workspace])
  function visit(location:Location) {
    navigate({...location})
    rename(false)
    showArchives(false)
    storage.setItem(recent,location.id)
  }
  function choose(value:string,message?:string) {
    if (id && (value!==id || target.message!==message)) setBack(old=>[...old.slice(-99),target])
    setNext([])
    visit({id:value,...(message?{message}:{})})
  }
  async function locateHit(hit:typeof hits[number]) {
    setCreating(true);setError('')
    try {
      const result=await window.amp.conversation(workspace,{version:1,command:'conversation.snapshot',conversationId:hit.conversationId,before:null,limit:1})
      if(result.kind!=='snapshot') return
      let c=result.conversation
      if(c.branchId!==hit.branchId) {
        const switched=await window.amp.conversation(workspace,{version:1,command:'branch.change',requestId:crypto.randomUUID(),
          conversationId:c.id,branchId:c.branchId,revision:c.revision,op:'switch',target:hit.branchId})
        if(switched.kind!=='created') return
        c=switched.conversation
      }
      setList(old=>old.map(entry=>entry.id===c.id?c:entry))
      choose(c.id,hit.messageId)
    } catch {setError('暂时无法定位该分支，请刷新后重试。')}
    finally {setCreating(false)}
  }
  function move(forward:boolean) {
    const from=forward?next:back
    const dest=from.at(-1)
    if (!dest) return
    if (forward) {setNext(from.slice(0,-1));setBack([...back,target])}
    else {setBack(from.slice(0,-1));setNext([...next,target])}
    visit(dest)
  }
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
        const related=link?await window.amp.conversation(workspace,{version:1,command:'conversation.work',conversationId:result.conversation.id}):null
        const message=related?.kind==='work'?related.items.find(i=>i.taskId===taskId)?.messageId:undefined
        choose(result.conversation.id,message)
      }
    } catch { setError('未能新建对话，请重新打开核实。') }
    finally {setCreating(false)}
  }
  async function edit(change:Extract<ConversationRequest,{command:'conversation.edit'}>['change'],conversationId=id) {
    setCreating(true)
    setError('')
    try {
      const result = await window.amp.conversation(workspace,{version:1,command:'conversation.edit',conversationId,change})
      if (result.kind==='list') {
        setList(result.conversations)
        rename(false)
        if ('archived' in change) {
          setNext([])
          setBack(old=>old.filter(l=>l.id!==conversationId))
          visit({id:change.archived?(result.conversations[0]?.id ?? ''):conversationId})
        }
      }
    } catch {setError('未能更新会话，请重新打开核实。')}
    finally {setCreating(false)}
  }
  const links:Links={workspace,linked:task=>work.items.some(i=>i.taskId===task),mode:layout,switchTo:changeLayout,open:(task,artifact)=>{openWork(task,artifact);close()},
    locate:message=>choose(id,message),insert:(text,plan)=>{if(active.current===id) insert.current?.(text,plan)}}
  return <WorkLinks.Provider value={links}><dialog className="chat" data-layout={layout} aria-label="项目对话" ref={dialog} onCancel={close} onKeyDown={e=>{
    if (e.altKey && ['ArrowLeft','ArrowRight'].includes(e.key) && !(e.target as HTMLElement).closest('textarea,input,select')) {
      e.preventDefault();move(e.key==='ArrowRight')
    }
  }}>
    <nav className="chat-nav" aria-label="项目会话">
      <div className="row"><h2>对话</h2>
        <button className="quiet" disabled={!back.length} aria-label="后退" onClick={()=>move(false)}>←</button>
        <button className="quiet" disabled={!next.length} aria-label="前进" onClick={()=>move(true)}>→</button></div>
      <button className="primary" onClick={()=>{search('');void create()}} disabled={model===undefined || creating}><Icon name="plus"/>新建对话</button>
      {taskId && <button onClick={()=>void create(true)} disabled={model===undefined || creating}>关联当前任务</button>}
      <select aria-label="对话工作模式" value={layout} onChange={e=>changeLayout(e.target.value as Layout)}>
        {modes.map(mode=><option value={mode} key={mode}>{labels[mode]}</option>)}</select>
      <input type="search" aria-label="搜索对话"  placeholder="搜索标题和消息" maxLength={200} value={query} onChange={e=>{search(e.target.value);showArchives(false)}}/>
      <div className="chat-items">
        {archives ? <section><small>已归档 · 点击恢复</small>
          {archived.map(c=><button key={c.id} disabled={creating} onClick={()=>void edit({archived:false},c.id)}>恢复 · {c.title}</button>)}
        </section> : <>
        {[true,false].map(pinned=>{
          const rows = list.filter(c=>!!c.pinned===pinned && c.title.toLowerCase().includes(query.trim().toLowerCase()))
          return rows.length>0 && <section key={String(pinned)}><small>{pinned?'已置顶':'最近对话'}</small>
            {rows.map(c=><button key={c.id} className="quiet" aria-pressed={c.id===id} title={c.title} onClick={()=>choose(c.id)}>{c.title}</button>)}
          </section>
        })}
        {!!hits.length && <section><small>消息匹配</small>
          {hits.map((hit,i)=><button key={i} className="quiet" disabled={creating} onClick={()=>void locateHit(hit)}>
            {list.some(c=>c.id===hit.conversationId&&c.branchId!==hit.branchId)?'切换分支 · ':''}{hit.excerpt}</button>)}
        </section>}
        </>}
      </div>
      <button className="quiet" aria-pressed={archives} onClick={()=>{showArchives(!archives);search('')}}>{archives?'返回会话':'查看归档'}</button>
      <label><input type="checkbox" defaultChecked={storage.getItem("amp.chat.start."+workspace)==="yes"} onChange={e=>storage.setItem("amp.chat.start."+workspace,e.target.checked?"yes":"")}/> 打开项目时进入对话</label>
    </nav>
    <div className="chat-body">
    <div className="row chat-title">
      {current && (editing ? <form onSubmit={e=>{
        e.preventDefault()
        const title=new FormData(e.currentTarget).get('title')
        if(typeof title==='string' && title.trim()) void edit({title})
      }}><input autoFocus required maxLength={200} name="title" aria-label="对话标题" defaultValue={current.title}
        onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();rename(false)}}}/>
        <button disabled={creating}>保存</button><button type="button" onClick={()=>rename(false)}>取消</button></form> :
        <><h2 title={current.title}>{current.title}</h2><button className="quiet" onClick={()=>rename(true)}>重命名</button>
        <button disabled={creating} className="quiet" onClick={()=>void edit({pinned:!current.pinned})}>{current.pinned?'取消置顶':'置顶'}</button>
        <button disabled={creating} className="quiet" onClick={()=>void edit({archived:true})}>归档</button></>)}
      <button className="quiet" aria-label="关闭对话" onClick={close}><Icon name="close"/></button>
    </div>
    {error && <p role="alert">{error}</p>}
    {model!==undefined && <small>{model ? model+' · 项目工作区' :
      '未配置模型，可查看历史并保留草稿。请设置 AMP_DESKTOP_LIVE=deepseek 和 DEEPSEEK_API_KEY 后重启。'}</small>}
    {!!work.items.length && <button className="quiet work-toggle" aria-expanded={!collapsed} onClick={()=>collapse(!collapsed)}>
      {collapsed?'展开项目执行':'收起项目执行'} · {work.items.length}</button>}
    {work.error && <button onClick={work.refresh}>执行状态未同步，点击核实</button>}
    {current ? <Thread sync={(c,message)=>{
      setList(old=>old.map(entry=>entry.id===c.id?c:entry))
      if(active.current===c.id) {work.refresh();navigate({id:c.id,...(message?{message,preview:true}:{})})}
    }} insert={insert} revision={revision} work={work} target={target} key={current.branchId} branch={current.branchId} slot={slot} workspace={workspace} id={id} available={!!model}/> :
      <p>{model===undefined?'正在连接…':'新建对话，写下你的第一个问题。'}</p>}
    </div>
    {current && !work.error && <WorkRail collapsed={collapsed} key={id} reply={async(taskQuestion,text)=>{
      try {
        const s=await window.amp.conversation(workspace,{version:1,command:'conversation.snapshot',conversationId:id,before:null,limit:1})
        if (s.kind!=='snapshot') return false
        const r=await window.amp.conversation(workspace,{version:1,command:'turn.submit',intent:'execute',taskQuestion,conversationId:id,
          requestId:crypto.randomUUID(),branchId:s.conversation.branchId,revision:s.conversation.revision,
          expectedHead:s.conversation.headMessageId,parts:[{kind:'text',text}]})
        advance(v=>v+1);work.refresh()
        return r.kind==='accepted'
      } catch {setError('问题可能已处理，请核对执行记录。');return false}
    }} workspace={workspace} items={work.items} refresh={work.refresh} available={!!model}/>}
  </dialog></WorkLinks.Provider>
}

function Thread({sync,workspace,id,branch,slot,available,target,work,revision,insert}:{sync:(c:Conversation,message?:string)=>void;insert:InsertRef;revision:number;work:ReturnType<typeof useWork>;target:Location;branch:string;slot:number;workspace:string;id:string;available:boolean}) {
  const key='amp.drafts.'+JSON.stringify([workspace,id,branch,'chat',slot])
  const legacy=slot===0?'amp.chat.draft.'+JSON.stringify([workspace,id]):key+'.legacy'
  const {text,update,initial,volatile,select}=useChatDraft(key,legacy)
  const {snapshot,error,reload,refreshing} = useConversation(workspace,id,revision)
  const {pending,submit,checking,unconfirmed,discard} = useChatSend(workspace,key,()=>{reload();work.refresh()})
  const focusCandidate=useRef<{branchId:string;messageId:string}>()
  const [selected,review]=useState<Selection>()
  useEffect(()=>{
    if(snapshot && snapshot.conversation.branchId!==branch) sync(snapshot.conversation,
      focusCandidate.current?.branchId===snapshot.conversation.branchId?focusCandidate.current.messageId:undefined)
  },[snapshot,branch])
  const turn = snapshot?.turns.at(-1)
  function questionText(turnId:string) {
    const answer=snapshot?.messages.find(m=>m.turnId===turnId&&m.role==='assistant')
    return snapshot?.messages.find(m=>m.role==='user'&&(m.turnId===turnId||m.id===answer?.parentId))
      ?.parts.map(p=>p.kind==='text'?p.text:'').join('')??''
  }
  const plan=snapshot?.turns.slice().reverse().find(t=>!t.inherited && t.intent==='plan' && t.status==='done')
  const running=snapshot?.turns.find(t=>t.status==='running')
  const busy=!!running||!!snapshot?.turns.some(t=>t.status==='queued')
  const [selection,setSelection] = useState<Submit['replyTo']>()
  const reply = turn?.question && selection?.questionId===turn.id ? selection : undefined
  const [mode,setMode]=useState<Mode>('chat')
  const [paths,change]=useState<string[]>([])
  const [notice,notify]=useState('')
  useEffect(()=>{
    insert.current=(extra,plan)=>{
      const value=text+(text?'\n\n':'')+extra
      if(value.length>10000) {notify('内容超过消息上限，请缩小引用范围。');return}
      notify('')
      update(value)
      setMode(plan?'plan':'chat')
      change([])
      document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus()
    }
    return ()=>{insert.current=null}
  },[text,insert,update])
  const disabled = !!selected || branch!==snapshot?.conversation.branchId || (mode!=='chat' && mode!=='plan' && !paths.length) || !available || refreshing || !snapshot || !!pending || !text.trim() || !!error || (!!turn?.question && !reply)
  async function send() {
    if (!snapshot || disabled) return
    const c = snapshot.conversation
    const request:Submit = {version:1,command:'turn.submit',requestId:crypto.randomUUID(),conversationId:id,
      branchId:c.branchId,expectedHead:c.headMessageId,revision:c.revision,intent:mode,...(mode==='chat'?{}:{sources:paths}),...(reply ? {replyTo:reply} : {}),parts:[{kind:'text',text}]}
    const sent=submit(request)
    setMode('chat');change([])
    update('')
    await sent
  }
  return <>
    <ChatLog workspace={workspace} id={id} snapshot={snapshot} target={target} selected={selected} review={review}/>
    {snapshot && <History focus={(branchId,messageId)=>{focusCandidate.current=messageId?{branchId,messageId}:undefined}} key={selected?.message.id??'head'} available={available} submit={submit} workspace={workspace} snapshot={snapshot} selected={selected} close={()=>review(undefined)}
      reload={reload} locked={refreshing||!!pending}/>}
    {running && <small role="status">正在回答…</small>}
    {!selected && snapshot && <ChatQueue draft={value=>insert.current?.(value,false)} workspace={workspace} snapshot={snapshot} reload={reload}/>}
    <span className="visually-hidden" role="status">{turn?.outcome==="answered"?"回答已完成":turn?.question?"请选择引用版本":""}</span>
    {snapshot?.turns.some(t=>t.status==='interrupted') && <details>
      <summary>上次对话中断，未自动重发。</summary>
      {snapshot.turns.filter(t=>t.status==='interrupted').map(t=>{
        const prompt=questionText(t.id)
        return <div key={t.id} className="row">
          <small>{t.outcome==='NOT_STARTED'?'未开始':'请求结果未知，可能已计费'} · {prompt.slice(0,40)}</small>
          <button disabled={!prompt} onClick={()=>insert.current?.(prompt,false)}>复制问题到草稿</button>
        </div>
      })}
    </details>}
    {turn?.status==='failed' && <p role="alert">回答失败，{turn.outcome==='SOURCE_UNAVAILABLE'?'请检查文件是否存在、为 UTF-8 文本且未超过 32 KiB。':turn.outcome}</p>}
    {!selected && turn?.question && <fieldset className="stack">
      <legend>请选择要引用的成果，仅发送路径、版本和摘要</legend>
      {turn.question.options.map(o=><label key={o.artifactId}>
        <input type="radio" name="artifact" checked={reply?.artifactId===o.artifactId}
          onChange={()=>setSelection({questionId:turn.id,artifactId:o.artifactId})} />
        {o.path} · 版本 {o.version} · {o.digest.slice(0,12)}
      </label>)}
      <small>选好后输入追问并发送。</small>
    </fieldset>}
    {error && <p role="alert">{error}<button onClick={reload}>刷新记录</button></p>}
    {pending && unconfirmed && <div className="row" role="alert">
      未确认送达，请先核对记录。
      <button disabled={checking} onClick={()=>void submit(pending)}>用原请求重试</button>
      <button disabled={checking || !!text} onClick={()=>{
        const original=pending.parts.map(p=>p.text).join('')
        update(original);discard();reload()
      }}>恢复到空草稿</button>
      <button disabled={checking} onClick={()=>{discard();reload()}}>清除待发记录</button>
    </div>}
    {turn?.outcome!=='WITHDRAWN' && turn && ['failed','cancelled','interrupted'].includes(turn.status) && <div className="row">
      {turn.status==='cancelled' && <small role="status">已停止生成</small>}
      <button disabled={!!text} onClick={()=>{
        update(questionText(turn.id))
      }}>取回问题并编辑重试</button>
    </div>}
    {notice && <small role="alert">{notice}</small>}
    {volatile && <small role="alert">本机存储不可用，草稿仅保留在当前窗口。</small>}
    {!selected && plan && !busy && !turn?.question && snapshot && <WorkPlan workspace={workspace} key={plan.id+String(plan.id===turn?.id)} current={plan.id===turn?.id} turn={plan} items={work.items}
      disabled={!!pending || refreshing || !!error || !available || work.error}
      answer={snapshot.messages.find(m=>m.turnId===plan.id && m.role==='assistant')?.parts.map(p=>p.kind==='text'?p.text:'').join('') ?? ''}
      submit={(fields,description)=>{
        const c=snapshot.conversation
        void submit({version:1,command:'turn.submit',requestId:crypto.randomUUID(),conversationId:id,branchId:branch,
          expectedHead:c.headMessageId,revision:c.revision,intent:fields.launch?'execute':'plan',parts:[{kind:'text',text:description}],...fields})
      }}/>}
    <ProjectScope workspace={workspace} mode={mode} setMode={setMode} paths={paths} change={change} locked={!!turn?.question}/>
    <ChatComposer select={select} initial={initial} text={text} change={update} disabled={disabled}
      send={send} busy={!!running} enqueue={busy} stop={async()=>{
        if (!running) return
        await window.amp.conversation(workspace,{version:1,command:'turn.cancel',conversationId:id,turnId:running.id})
        reload()
      }}/>
  </>
}
