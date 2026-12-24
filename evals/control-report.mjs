import {readFileSync,writeFileSync} from 'node:fs'
import {summarize} from './control-metrics.mjs'
import assert from 'node:assert/strict'

function dashboard(runs,summary) {
  const get=id=>document.getElementById(id)
  const add=(parent,tag,text,cls)=>{
    const node=document.createElement(tag)
    if (text!=null) node.textContent=text
    if (cls) node.className=cls
    parent.append(node)
    return node
  }
  const pct=x=>x==null?'—':(100*x).toFixed(1)+'%'
  const rows=runs.flatMap((run,index)=>run.rows.map(r=>({...r,index})))
  const labels={reference:'参考恢复',negative:'负例重放'}
  const name=i=>(i+1)+' · '+(Object.hasOwn(labels,runs[i].label)?labels[runs[i].label]:runs[i].label)
  function options(id,values) {
    for (const v of new Set(values)) add(get(id),'option',id==='run'?name(v):v).value=v
  }
  options('run',runs.map((_,i)=>i))
  options('domain',rows.map(r=>r.domain))
  options('split',rows.map(r=>r.split))
  options('reason',rows.map(r=>r.reason))
  const same=runs.every(r=>r.dataset===runs[0].dataset&&
    r.rows.map(t=>t.key).sort().join()===runs[0].rows.map(t=>t.key).sort().join())
  get('note').textContent=same?'各组使用相同数据和任务范围。':'数据版本或题目范围不同，请按组解读。'
  const fields={toolMatch:'工具一致',argumentMatch:'参数一致',accepted:'调用接受',turns:'平均轮数',
    efficiency:'成功效率',evidence:'证据补齐',verified:'工程验收'}
  function redraw() {
    const items=rows.filter(r=>['domain','split'].every(k=>!get(k).value||get(k).value===r[k]))
    const table=get('metrics'),bars=get('bars')
    table.replaceChildren()
    bars.replaceChildren()
    const header=add(table,'tr')
    for (const h of ['评测组','恢复通过',...Object.values(fields)]) add(header,'th',h)
    runs.forEach((run,i)=>{
      const group=items.filter(r=>r.index===i)
      if (!group.length) return
      const s=summary(group),tr=add(table,'tr')
      const title=add(tr,'td',name(i))
      add(title,'small',run.policy+' · '+(run.release?.tag??'本地')+' · '+run.dataset.slice(0,10))
      title.title=JSON.stringify({dataset:run.dataset,release:run.release,episodes:run.episodes})
      add(tr,'td',s.passed+'/'+s.total+' · '+pct(s.recoveryRate),'strong')
      for (const k of Object.keys(fields)) {
        const m=s.metrics[k]
        const cell=add(tr,'td',k==='turns'&&m?m.value.toFixed(2):pct(m?.value))
        if (m) cell.title=m.sum+' / '+m.count
      }
      const card=add(bars,'article')
      add(card,'b',name(i))
      for (const d of new Set(group.map(r=>r.domain))) {
        const a=summary(group.filter(r=>r.domain===d))
        const line=add(card,'div',null,'line')
        add(line,'span',d)
        const track=add(line,'div',null,'track')
        add(track,'div').style.width=pct(a.recoveryRate)
        add(line,'span',a.passed+' / '+a.total)
      }
      add(card,'small','工具与评分反馈 · 含最终恢复成功的轨迹')
      const feedback=new Map()
      for (const r of group) for (const e of r.events) {
        const key=(e.tool??'环境')+' / '+e.code
        feedback.set(key,(feedback.get(key)??0)+1)
      }
      if (!feedback.size) add(card,'span','无')
      for (const [key,value] of [...feedback].sort((a,b)=>b[1]-a[1]))
        add(card,'div',key+' × '+value,'feedback')
      add(card,'small','未通过原因')
      if (!Object.keys(s.failures).length) add(card,'span','无')
      for (const [k,n] of Object.entries(s.failures)) {
        const btn=add(card,'button',k+' · '+n)
        btn.onclick=()=>{get('run').value=i;get('reason').value=k;get('query').value='';cases()}
      }
    })
    cases()
  }
  function cases() {
    const list=get('list')
    list.replaceChildren()
    const filtered=rows.filter(r=>['domain','split','reason'].every(k=>!get(k).value||get(k).value===r[k])&&
      (!get('run').value||+get('run').value===r.index)&&r.id.toLowerCase().includes(get('query').value.trim().toLowerCase()))
    get('count').textContent=filtered.length+' 条'
    for (const r of filtered) {
      const item=add(list,'details')
      const line=add(item,'summary')
      add(line,'b',r.passed?'通过':'失败',r.passed?'ok':'bad')
      add(line,'span',name(r.index)+' / '+r.domain+' / '+r.id)
      add(line,'span',r.reason+' · '+(r.newTurns??'—')+' 轮')
      item.ontoggle=()=>{
        if (!item.open||item.children.length>1) return
        if (r.error) add(item,'pre',JSON.stringify(r.error))
        for (const h of r.history) {
          const step=add(item,'details',null,'step')
          add(step,'summary',(h.turn<=r.failedTurn?'接手前':'接手后')+' · '+h.turn+' · '+
            (h.request?.name??'无效请求')+' · '+(h.response.code??(h.response.ok?'已接受':'拒绝')))
          add(step,'pre',JSON.stringify({request:h.request,response:h.response},null,2))
        }
        add(item,'pre',JSON.stringify({events:r.events,score:r.score},null,2))
      }
    }
  }
  for (const k of ['domain','split']) get(k).onchange=redraw
  for (const k of ['reason','run','query']) get(k).oninput=cases
  redraw()
}

export function render(reports) {
  assert.ok(reports.length,'EMPTY_REPORT')
  for (const r of reports) {
    assert.equal(r.version,'amp.control.metrics.v1')
    assert.deepEqual(summarize(r.rows),r.overall,'METRICS_CHANGED')
  }
  const data=JSON.stringify(reports).replaceAll('<','\\u003c')
  const template=readFileSync(new URL('./control-report.html',import.meta.url),'utf8')
  return template.replace('/*BOOT*/',()=> '('+dashboard.toString()+')('+data+','+summarize.toString()+')')
}
if (import.meta.main) {
  const [out,...files]=process.argv.slice(2)
  writeFileSync(out,render(files.map(file=>JSON.parse(readFileSync(file)))),{flag:'wx'})
}
