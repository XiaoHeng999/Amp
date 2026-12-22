import { useEffect, useState } from 'react'
import type { ConversationResult,Turn } from '../../../contracts/conversation'
import { Icon } from './Icon'

export const intents={chat:'聊天',analyze:'分析',plan:'规划',review:'审阅',execute:'执行'}
export type Mode=keyof typeof intents
type Entry=Extract<ConversationResult,{kind:'files'}>['items'][number]

export function Explorer({workspace,paths,change,directories=false}:{workspace:string;paths:string[];change:(paths:string[])=>void;directories?:boolean}) {
  const [folder,open]=useState('')
  const [items,setItems]=useState<Entry[]>()
  const [query,filter]=useState('')
  const [error,fail]=useState(false)
  useEffect(()=>{
    let active=true
    setItems(undefined)
    fail(false)
    filter('')
    window.amp.conversation(workspace,{version:1,command:'project.browse',folder}).then(r=>{
      if (active && r.kind==='files') setItems(r.items)
    }).catch(()=>{if(active) fail(true)})
    return ()=>{active=false}
  },[workspace,folder])
  return <div className="scope-files">
    <div className="row">
      <button disabled={!folder} onClick={()=>open(folder.split('/').slice(0,-1).join('/'))}>上一级</button>
      <strong>{folder || '项目根目录'}</strong>
      <input aria-label={directories?'筛选目录':'筛选文件'} type="search" placeholder="筛选当前目录" value={query} onChange={e=>filter(e.target.value)}/>
    </div>
    {directories && <div className="row">
      <button disabled={!folder || !items || error || paths.includes(folder) || paths.length>=6}
        onClick={()=>change([...paths,folder])}>授权当前目录只读</button>
      <small>{folder?'含子目录，文件内容可能发送给模型。':'请进入子目录后授权。'}</small>
    </div>}
    {error?<small role="alert">无法访问目录</small>:!items?<small>正在加载目录…</small>:
      <div className="scope-grid">{items.filter(i=>(!directories || i.directory) && i.name.toLowerCase().includes(query.toLowerCase())).map(i=>{
        const path=folder?folder+'/'+i.name:i.name
        const checked=paths.includes(path)
        return i.directory?<button key={path} onClick={()=>open(path)}><Icon name="folder"/>{i.name}</button>:
          <button key={path} aria-pressed={checked} disabled={!checked && paths.length>=6}
            onClick={()=>change(checked?paths.filter(p=>p!==path):[...paths,path])}>
            <Icon name={checked?'check':'file'}/>{i.name}</button>
      })}</div>}
    {items?.length===500 && <small>仅显示前 500 项</small>}
  </div>
}

export function ProjectScope({workspace,mode,setMode,paths,change,locked}:{
  workspace:string;mode:Mode;setMode:(m:Mode)=>void;paths:string[];change:(paths:string[])=>void;locked:boolean
}) {
  const [expanded,setExpanded]=useState(false)
  return <div className="scope">
    <div className="row" role="group" aria-label="工作意图">
      {(['chat','analyze','plan','review'] as const).map(m=><button key={m} aria-pressed={mode===m}
        disabled={locked && m!=='chat'} onClick={()=>{setMode(m);setExpanded(m!=='chat' && !paths.length)}}>{intents[m]}</button>)}
      {mode!=='chat' && <button onClick={()=>setExpanded(!expanded)} aria-expanded={expanded}><Icon name="folder"/>{expanded?'收起目录':'选择文件'} · {paths.length}/6</button>}
    </div>
    {mode!=='chat' && <>
      {expanded && <Explorer workspace={workspace} paths={paths} change={change}/>}
      <small>只读 · 发送时将所选 UTF-8 文件正文交给模型，每份最多 32 KiB。</small>
      <div className="row">{paths.map(p=><button key={p} aria-label={'移除 '+p} onClick={()=>change(paths.filter(v=>v!==p))}>{p} ×</button>)}</div>
    </>}
  </div>
}

export function Evidence({turn}:{turn:Turn}) {
  if (turn.intent==='chat' || turn.intent==='restore') return null
  return <div className="source-note">
    <strong>{intents[turn.intent]}</strong>
    {turn.plan && <details><summary>V{turn.plan.version} · {turn.plan.steps.length} 个步骤</summary>
      {turn.plan.steps.map((s,i)=><p key={i}>{i+1}. {s.goal} → {s.target}{s.submitForApproval?' · 补丁自动送审':s.patchDraft?' · 仅生成补丁草稿':''}{s.checkId?' · 检查学习率 0.001':''}{s.after?' · 依赖 '+s.after:''}{s.readRoots?.length?' · 只读目录（含子目录） '+s.readRoots.join('、'):''}</p>)}</details>}
    {turn.sources?.map(s=><small key={s.path} title={s.digest}>{s.path} · {turn.plan?'已列入范围':s.digest?
      s.bytes+' B · '+s.elapsedMs+' ms · '+s.digest.slice(0,10):'未完成读取'}</small>)}
  </div>
}
