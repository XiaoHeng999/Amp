import { Explorer } from './ProjectScope'
import { useState } from 'react'
import type { PlanStep,Submit,Turn,WorkItem } from '../../../contracts/conversation'

export function suggestedSteps(text:string) {
  const steps:PlanStep[]=[]
  for (const line of text.split('\n')) {
    const match=/^\s*\d+[.)、]\s*(.+?)\s*(?:->|→)\s*(.+?)\s*$/.exec(line)
    if (match?.[1] && match[2]) steps.push({goal:match[1].trim(),target:match[2].replace(/[`*]/g,'').replace(/[。.]$/,''),after:0})
  }
  return steps.slice(0,8)
}

const blank={goal:'',target:'',after:0}
export function WorkPlan({workspace,turn,answer,disabled,submit,items,current}:{workspace:string;current:boolean;items:WorkItem[];turn:Turn;answer:string;disabled:boolean;submit:(fields:Pick<Submit,'steps'|'sources'|'launch'>,description:string)=>void}) {
  const [selected,choose]=useState<number[]>([])
  const assigned=items.filter(i=>i.planId===turn.id).map(i=>i.position)
  const required=new Set(selected)
  // Dependencies always point to an earlier step. Walk backwards to include the entire chain.
  const steps=turn.plan?.steps ?? []
  for (let i=steps.length-1;i>=0;i--) {
    const after=steps[i]?.after
    if (required.has(i+1) && after && !assigned.includes(after)) required.add(after)
  }
  const ordered=[...required].sort((a,b)=>a-b)
  const missing=ordered.filter(position=>!selected.includes(position))
  const [edit,setEdit]=useState(false)
  const [picker,setPicker]=useState<number | null>(null)
  const [rows,setRows]=useState<PlanStep[]>(()=>{
    const items=turn.plan?.steps ?? suggestedSteps(answer)
    return items.length?items:[{...blank}]
  })
  const paths=turn.sources?.map(s=>s.path) ?? []
  const [problem,fail]=useState('')
  function update(i:number,patch:Partial<PlanStep>) {
    setRows(rows.map((item,k)=>{
      if (i!==k) return item
      const next={...item,...patch}
      if (!next.patchDraft) delete next.submitForApproval
      if (!next.patchDraft || next.target.trim()!=='src/config.py') delete next.checkId
      return next
    }))
    fail('')
  }
  function save() {
    const targets=rows.map(r=>r.target.trim().toLowerCase())
    if (rows.some(r=>!r.goal.trim() || !r.target.trim() || r.target.split('/').some(s=>!s || s.startsWith('.') || /[\\:*?"<>|]/.test(s))) ||
      new Set(targets).size!==targets.length) {fail('请填写目标和不同的项目相对路径，例如 docs/report.md。');return}
    if (rows.some(r=>r.patchDraft && !paths.includes(r.target.trim()) &&
      !r.readRoots?.some(root=>r.target.trim().startsWith(root+'/')))) {
      fail('请将补丁目标选为共用文件，或授权其所在目录只读。目标必须是已有文件。')
      return
    }
    submit({steps:rows.map(r=>({...r,target:r.target.trim()})),sources:paths},'保存工作计划 · '+rows.length+' 项')
  }
  return <details className="work-plan" open={edit || (current && !!turn.plan)} onToggle={e=>{if(!e.currentTarget.open) setEdit(false)}}>
    <summary>{turn.plan?'工作计划 · V'+turn.plan.version:'检查并编辑 AI 计划'}</summary>
    <small>各步骤共用文件 · {paths.join('、') || '无'}。保存仅记录版本，文件变更仍需审批。</small>
    {!edit && turn.plan ? <>
      <ol>{turn.plan.steps.map((s,i)=><li key={i}><label><input type="checkbox" aria-label={'选择步骤 '+(i+1)}
        disabled={assigned.includes(i+1)} checked={selected.includes(i+1)}
        onChange={e=>choose(e.target.checked?[...selected,i+1]:selected.filter(n=>n!==i+1))}/>{s.goal}</label> → {s.target}{s.submitForApproval?' · 补丁自动送审':s.patchDraft?' · 仅生成补丁草稿':''}{s.checkId?' · 检查学习率 0.001':''}{s.after?' · 依赖 '+s.after:''}
        {!!s.readRoots?.length && <small className="plan-roots">只读目录（含子目录） {s.readRoots.join('、')}</small>}</li>)}</ol>
      {missing.length>0 && <div className="row">
        <small role="alert">还需选择前置步骤 {missing.join('、')}。</small>
        <button disabled={disabled} onClick={()=>choose(ordered)}>补选前置步骤</button>
      </div>}
      {selected.length>0 && <small>已选 {selected.length} 项。创建后仍需启动任务，未勾选自动送审的草稿会暂停，写入前逐项审批。</small>}
      <div className="row">
        <button onClick={()=>setEdit(true)}>编辑新版本</button>
        <button className="primary" disabled={disabled || !selected.length || missing.length>0 || selected.some(i=>assigned.includes(i))}
          onClick={()=>submit({launch:{planId:turn.id,positions:ordered}},'创建执行任务 · 计划 V'+turn.plan?.version+' · 步骤 '+ordered.join('、'))}>
          确认创建所选任务
        </button>
      </div>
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
          setPicker(null)
          setRows(rows.filter((_,k)=>k!==i).map(item=>({...item,after:item.after>i+1?item.after-1:item.after})));fail('')
        }}>×</button>
        <div className="plan-roots">
          <div className="row">
            <button aria-label={'选择只读目录 '+(i+1)} aria-expanded={picker===i} onClick={()=>setPicker(picker===i?null:i)}>
              {picker===i?'收起目录':'添加只读目录'} · {r.readRoots?.length ?? 0}/6
            </button>
            {r.readRoots?.map(root=><button key={root} aria-label={'移除只读目录 '+root} title={root}
              onClick={()=>update(i,{readRoots:r.readRoots?.filter(p=>p!==root) ?? []})}>{root} ×</button>)}
          </div>
          <label className="row"><input type="checkbox" checked={!!r.patchDraft}
            onChange={e=>update(i,{patchDraft:e.target.checked})}/>生成补丁草稿（仅已有文件）</label>
          {r.patchDraft && <label className="row"><input type="checkbox" checked={!!r.submitForApproval}
            onChange={e=>update(i,{submitForApproval:e.target.checked})}/>生成后自动送审，批准前不写入</label>}
          {r.patchDraft && r.target.trim()==='src/config.py' && <label className="row">
            <input type="checkbox" checked={!!r.checkId} onChange={e=>{
              const next={...r}
              if(e.target.checked) next.checkId='training-rate'
              else delete next.checkId
              setRows(rows.map((item,k)=>k===i?next:item))
            }}/>检查学习率为 0.001，保留批大小及其他内容（仅数字配置，失败可修正一次）
          </label>}
          {picker===i && <Explorer directories workspace={workspace} paths={r.readRoots ?? []}
            change={readRoots=>{update(i,{readRoots});setPicker(null)}}/>}
        </div>
      </div>)}
      {problem && <p role="alert">{problem}</p>}
      <div className="row">
        <button disabled={rows.length>=8} onClick={()=>setRows([...rows,{...blank}])}>添加步骤</button>
        <button className="primary" disabled={disabled} onClick={save}>保存计划版本</button>
      </div>
    </>}
  </details>
}
