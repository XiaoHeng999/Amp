import { useState } from 'react'
import type { PlanStep,Submit,Turn } from '../../../contracts/conversation'

export function suggestedSteps(text:string) {
  const steps:PlanStep[]=[]
  for (const line of text.split('\n')) {
    const match=/^\s*\d+[.)、]\s*(.+?)\s*(?:->|→)\s*(.+?)\s*$/.exec(line)
    if (match?.[1] && match[2]) steps.push({goal:match[1].trim(),target:match[2].replace(/[`*]/g,'').replace(/[。.]$/,''),after:0})
  }
  return steps.slice(0,8)
}

const blank={goal:'',target:'',after:0}
export function WorkPlan({turn,answer,disabled,submit}:{turn:Turn;answer:string;disabled:boolean;submit:(fields:Pick<Submit,'steps'|'sources'>,description:string)=>void}) {
  const [edit,setEdit]=useState(false)
  const [rows,setRows]=useState(()=>{
    const items=turn.plan?.steps ?? suggestedSteps(answer)
    return items.length?items:[{...blank}]
  })
  const paths=turn.sources?.map(s=>s.path) ?? []
  const [problem,fail]=useState('')
  function update(i:number,patch:Partial<PlanStep>) {
    setRows(rows.map((item,k)=>i===k?{...item,...patch}:item))
    fail('')
  }
  function save() {
    const targets=rows.map(r=>r.target.trim().toLowerCase())
    if (rows.some(r=>!r.goal.trim() || !r.target.trim() || r.target.split('/').some(s=>!s || s.startsWith('.') || /[\\:*?"<>|]/.test(s))) ||
      new Set(targets).size!==targets.length) {fail('请填写目标和不同的项目相对路径，例如 docs/report.md。');return}
    submit({steps:rows.map(r=>({...r,target:r.target.trim()})),sources:paths},'保存工作计划 · '+rows.length+' 项')
  }
  return <details className="work-plan" open={edit || !!turn.plan} onToggle={e=>{if(!e.currentTarget.open) setEdit(false)}}>
    <summary>{turn.plan?'工作计划 · V'+turn.plan.version:'检查并编辑 AI 计划'}</summary>
    <small>可读文件 · {paths.join('、') || '无'}。保存仅记录版本，文件变更仍需审批。</small>
    {!edit && turn.plan ? <>
      <ol>{turn.plan.steps.map((s,i)=><li key={i}>{s.goal} → {s.target}{s.after?' · 依赖 '+s.after:''}</li>)}</ol>
      <button onClick={()=>setEdit(true)}>编辑新版本</button>
    </> : <>
      {rows.map((r,i)=><div key={i} className="work-step">
        <b>{i+1}</b>
        <input aria-label={'步骤目标 '+(i+1)} maxLength={1000} value={r.goal} placeholder="交付目标" onChange={e=>update(i,{goal:e.target.value})}/>
        <input aria-label={'输出路径 '+(i+1)} maxLength={400} value={r.target} placeholder="report.md" onChange={e=>update(i,{target:e.target.value})}/>
        <select aria-label={'前置步骤 '+(i+1)} value={r.after} onChange={e=>update(i,{after:Number(e.target.value)})}>
          <option value={0}>独立</option>{rows.slice(0,i).map((_,k)=><option key={k} value={k+1}>依赖 {k+1}</option>)}
        </select>
        <button disabled={rows.length===1} aria-label={'移除步骤 '+(i+1)} onClick={()=>{
          if(rows.some(item=>item.after===i+1)){fail('其他步骤依赖此项，请先修改前置步骤。');return}
          setRows(rows.filter((_,k)=>k!==i).map(item=>({...item,after:item.after>i+1?item.after-1:item.after})));fail('')
        }}>×</button>
      </div>)}
      {problem && <p role="alert">{problem}</p>}
      <div className="row">
        <button disabled={rows.length>=8} onClick={()=>setRows([...rows,{...blank}])}>添加步骤</button>
        <button className="primary" disabled={disabled} onClick={save}>保存计划版本</button>
      </div>
    </>}
  </details>
}
