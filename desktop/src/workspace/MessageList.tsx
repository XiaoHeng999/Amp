import { memo, useState } from 'react'
import type { Message, DisplayPart } from '../../../contracts/conversation'

export function Copy({value,label}:{value:string;label:string}) {
  const [state,setState] = useState('')
  return <button className="quiet copy" aria-label={label} onBlur={()=>setState('')}
    onClick={()=>{navigator.clipboard.writeText(value).then(()=>setState('已复制')).catch(()=>setState('复制失败'))}}>
    <span aria-live="polite">{state || label}</span>
  </button>
}

const roles = {user:'你',assistant:'Amp',tool:'工具',system:'系统'}
function PartRenderer({part}:{part:DisplayPart}) {
  if (part.kind==='unsupported') return <small>暂不支持的内容 · {part.originalKind}</small>
  return <p>{part.text}</p>
}

export const MessageRow = memo(function MessageRow({message:m}:{message:Message}) {
  const text = m.parts.map(p=>p.kind==='text'?p.text:'').join('')
  return <article data-message={m.id} data-role={m.role} tabIndex={-1}>
    <small>{roles[m.role]}{m.state==='partial'?' · 回复未完成':''}</small>
    {m.parts.map((part,i)=><PartRenderer key={i} part={part}/>)}
    {text && m.state!=='streaming' && <Copy value={text} label="复制消息"/>}
  </article>
})
