import {Checkpoints} from './Checkpoints'
import { VersionLines,useLinks } from './WorkLinks'
import { Composer,type Drafts } from './Composer'
import { useRef } from 'react'
import { useState } from 'react'
import type { WorkItem,ConversationResult } from '../../../contracts/conversation'
import { useSession } from '../session/useSession'
import { useCommands } from '../session/useCommands'
import { Badge } from './Controls'
import { Review,Timeline } from './Review'

export function WorkRail({items,workspace,refresh,available,reply,collapsed}:{
  collapsed:boolean;reply:Reply;items:WorkItem[];workspace:string;refresh:()=>void;available:boolean
}) {
  const [chosen,choose]=useState('')
  const guides=useRef(new Map<string,string>()).current
  const [attention,filter]=useState(false)
  const pending=items.filter(i=>i.blocked || i.status==='waiting' || i.status==='failed')
  const visible=attention && pending.length?pending:items
  const current=visible.find(i=>i.taskId===chosen) ?? visible.find(i=>i.status==='waiting') ?? visible.find(i=>!i.blocked && i.status==='ready') ?? visible.find(i=>i.status==='running') ?? visible[0]
  if (!current) return null
  const count=(status:string)=>items.filter(i=>i.status===status).length
  return <aside hidden={collapsed} className="work-rail" aria-label="项目执行">
    <h2>项目执行</h2>
    <small>完成 {count('completed')} / {items.length} · 待处理 {count('waiting')} · 失败 {count('failed')}</small>
    {pending.length>0 && <button aria-pressed={attention} onClick={()=>filter(!attention)}>
      {attention?'查看全部任务':'只看待处理、受阻和失败'} · {pending.length}</button>}
    <div className="work-list">
      {visible.map(item=><button key={item.taskId} aria-pressed={item.taskId===current.taskId}
        onClick={()=>choose(item.taskId)}>
        <span>{item.position?item.position+'. ':''}{item.title}</span>
        {item.blocked && item.status==='ready'?<small>等待前置</small>:<Badge status={item.status}/>}
      </button>)}
    </div>
    <Run guides={guides} reply={reply} key={current.taskId} item={current} workspace={workspace} refresh={refresh} available={available}/>
  </aside>
}

function DraftPreview({workspace,taskId,branchId,draft}:{
  workspace:string;taskId:string;branchId:string;draft:NonNullable<WorkItem['draft']>
}) {
  const [state,setState]=useState<Extract<ConversationResult,{kind:'draftDiff'}>|'loading'|'error'>()
  async function load() {
    setState('loading')
    try {
      const result=await window.amp.conversation(workspace,{version:1,command:'work.preview',taskId,branchId,
        candidateId:draft.candidateId,draftVersion:draft.version})
      if(result.kind==='draftDiff' && result.candidateId===draft.candidateId && result.version===draft.version) setState(result)
      else setState('error')
    } catch { setState('error') }
  }
  if(typeof state==='object') return <div>
    <button onClick={()=>setState(undefined)}>收起差异</button>
    <small>生成时的原件与草稿 v{draft.version} 对比</small>
    {state.added!==null && state.removed!==null && <p>新增 {state.added} 行 · 删除 {state.removed} 行</p>}
    {state.truncated?<p>差异超过预览上限，无法展示完整内容。</p>:<pre className="draft-diff">{state.diff}</pre>}
  </div>
  return <div>
    <button disabled={state==='loading'} onClick={()=>void load()}>{state==='loading'?'正在读取…':'查看草稿差异'}</button>
    {state==='error' && <p role="alert">无法读取此版本，请刷新任务后重试。</p>}
  </div>
}

type Reply=(questionId:string,answer:string)=>Promise<boolean>
function Run({item,workspace,refresh,available,reply,guides}:{guides:Map<string,string>;reply:Reply;item:WorkItem;workspace:string;refresh:()=>void;available:boolean}) {
  const links=useLinks()
  const [revision,revise]=useState('')
  const [version,show]=useState('')
  const drafts=useRef<Drafts>(new Map()).current
  const taskId=item.taskId
  const [guide,showGuide]=useState(()=>guides.get(taskId) ?? '')
  function setGuide(text:string) {
    if (text) guides.set(taskId,text)
    else guides.delete(taskId)
    showGuide(text)
  }
  const [saving,save]=useState(false)
  const [notice,warn]=useState('')
  const receipt=useRef<{text:string;id:string}|null>(null)
  async function submitGuide() {
    save(true);warn('')
    try {
      if(receipt.current?.text!==guide) receipt.current={text:guide,id:crypto.randomUUID()}
      await window.amp.conversation(workspace,{version:1,command:'work.guide',requestId:receipt.current.id,taskId,text:guide})
      receipt.current=null
      if (guides.get(taskId)===guide) setGuide('')
      refresh()
    } catch {warn('未确认采纳，已保留输入。请核对当前执行状态。')}
    finally {save(false)}
  }
  const session=useSession(workspace,taskId,true)
  const {command,busy,changing,failure,progress,verify}=useCommands(workspace,taskId,session)
  const artifact=session.artifacts.find(a=>a.id===version)
  const task=session.selectedTask
  const action=session.action
  const act=(name:Parameters<typeof command>[0],fields:Record<string,string>)=>{
    void command(name,{...fields,branchId:item.branchId}).then(refresh)
  }
  return <>
    <div className="row">
      <button onClick={()=>links.open(taskId)}>打开任务页</button>
      {item.messageId && <button onClick={()=>links.locate(item.messageId)}>定位发起消息</button>}
    </div>
    {item.blocked && item.status==='ready' && <button disabled={saving||!available} aria-pressed={!!item.scheduled}
      onClick={()=>{
        save(true);warn('')
        void window.amp.conversation(workspace,{version:1,command:'work.schedule',taskId,enable:!item.scheduled})
          .then(refresh).catch(()=>warn('未能更改自动启动，请核对前置任务和计划版本。')).finally(()=>save(false))
      }}>{item.scheduled?'撤回自动启动':'前置交付后自动启动一次（调用模型）'}</button>}
    {item.guidance && <small>{item.guidance.applied?'已加入模型请求':!item.guidance.missed?'等待下一次模型请求':'未采纳，保留为草稿'} · {item.guidance.text}</small>}
    {item.guidance?.missed && <button onClick={()=>links.insert(item.guidance?.text??'')}>取回未采纳指导</button>}
    {item.planId && (guide || item.status==='ready'||item.status==='running') && <div className="stack">
      <textarea aria-label="下一步指导" placeholder="补充下一步指导，目标路径和权限保持不变" maxLength={2000} value={guide}
        disabled={saving} onChange={e=>setGuide(e.target.value)}/>
      <button disabled={saving||!guide.trim()||(item.guidance?.applied===false&&!item.guidance.missed)||!available} onClick={()=>void submitGuide()}>提交指导</button>
      {notice && <small role="alert">{notice}</small>}
    </div>}
    {item.planId && ['failed','cancelled'].includes(item.status) &&
      <button onClick={()=>links.insert('请重新规划：'+(task?.goal??item.title)+'\n'+(guide||item.guidance?.text||''),true)}>带入草稿重新规划</button>}
    <div className="work-goal">{task?.goal}</div>
    {item.draft && <section>
      <strong>补丁草稿 v{item.draft.version}</strong>
      <small title={item.draft.digest}> · SHA-256 {item.draft.digest.slice(0,12)}…</small>
      {item.draft.check && <p>学习率检查通过 · 规则 v{item.draft.check.version} · 第 {item.draft.check.attempt} 次检查</p>}
      {item.draft.check===null && <p>此草稿缺少当前规则的有效检查记录。</p>}
      <DraftPreview key={item.branchId+item.draft.candidateId} workspace={workspace} taskId={taskId} branchId={item.branchId} draft={item.draft}/>
      <button disabled={busy || !session.verified || task?.status!=='waiting' || item.draft.check===null}
        onClick={()=>item.draft && act('task.submitPatch',{taskId,candidateId:item.draft.candidateId,draftVersion:String(item.draft.version)})}>
        将此版本提交审批
      </button>
      <p>任务已暂停，未发起审批，原文件未改动。取消任务会撤销草稿。</p>
    </section>}
    <small>读取 {item.reads} 次 · 模型请求 {item.calls} 次 · {(item.elapsedMs/1000).toFixed(1)} 秒</small>
    {task?.status==='ready' && <button className="primary" disabled={busy || item.blocked || !available}
      onClick={()=>act('task.start',{taskId})}>启动此任务</button>}
    {action?.status!=='verify' && action?.status!=='intent' && (task?.status==='running'||task?.status==='waiting') && <button disabled={changing}
      onClick={()=>act('task.cancel',{taskId})}>取消此任务</button>}
    {session.questions.map(q=><section key={q.id}><h3>{q.text}</h3>
      <Composer drafts={drafts} scope={q.id} reply disabled={busy || !session.verified}
        submit={answer=>reply(q.id,answer)}/></section>)}
    {action && task?.status!=='cancelled' && <Review key={action.actionId} action={action} mode={links.mode}
      disabled={busy || !session.verified || task?.status!=='waiting'} inspect={()=>links.switchTo('workbench')}
      respond={choice=>act(choice,{actionId:action.actionId})}/>}
    {action?.status==='pending' && task?.status==='waiting' && <details className="revision">
      <summary>退回并重新规划</summary>
      <p>确认后旧提案永久失效。修订要求仅加入草稿，请重新选择输入文件后再发送。</p>
      <textarea rows={2} aria-label="修订要求" value={revision} maxLength={2000} onChange={e=>revise(e.target.value)}/>
      <button className="danger" disabled={!revision.trim() || busy || !session.verified} onClick={()=>{
        const instructions=revision
        void command('action.reject',{actionId:action.actionId,branchId:item.branchId}).then(ok=>{
          refresh()
          if (ok) links.insert('请重新规划 '+action.target+'，旧提案已拒绝。修订要求：'+instructions,true)
        })
      }}>确认拒绝并起草修订</button>
    </details>}
    {session.syncError && <p role="alert">{session.syncError}</p>}
    {task?.status==='failed' && session.latestEvent && <p role="alert">{session.latestEvent.text}</p>}
    {progress && <small role="status">{progress}</small>}
    {failure && <p role="alert">{failure}</p>}
    {verify && <button onClick={verify}>核实操作结果</button>}
    {session.errors.map((e,i)=><button key={i} onClick={e.retry}>{e.message} · 重试</button>)}
    {<Checkpoints available={!!session.artifacts.length} workspace={workspace} taskId={taskId} branchId={item.branchId} refresh={()=>{session.refresh();refresh()}}/>}
    {session.artifacts.map(a=><button key={a.id} aria-pressed={a.id===version} onClick={()=>show(a.id)}>查看 V{a.version} · {a.target}</button>)}
    {artifact && <VersionLines key={artifact.id} workspace={workspace} entry={artifact}/>}
    {version && !artifact && <small>此版本暂不可用，请重新选择。</small>}
    <details><summary>执行过程 · {session.events.length} 条事件</summary><Timeline events={session.events}/></details>
  </>
}
