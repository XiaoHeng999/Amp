const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const pct=v=>(100*v).toFixed(1)+'%'
const pp=v=>(v>0?'+':'')+(100*v).toFixed(1)
const table=(fields,rows)=>'<div><table><thead><tr>'+fields.map(f=>'<th>'+esc(f)+'</th>').join('')+
  '</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
function rate(r) {
  if (!r) return '—'
  return '<span style="--w:'+pct(r.passed/r.total)+'">'+r.passed+' / '+r.total+'</span>'
}
export function overview({results,contrasts,pairs}) {
  const domains=[...new Set(results.flatMap(r=>Object.keys(r.domains)))]
  const groups=[...new Set(results.map(r=>r.group))]
  const byDir=new Map(results.map(r=>[r.dir,r]))
  const label=r=>esc(r.client+' · '+r.strategy)
  const html=['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>Amp · 模型恢复对照</title><style>',
    'body{margin:auto;max-width:1240px;background:#f3f6f7;color:#132f40;padding:3%;font:15px/1.6 system-ui,sans-serif;font-variant-numeric:tabular-nums}',
    'h1{margin:6px 0}h2{margin:28px 0 10px}b,a{color:#006d60}a{font-size:15px;float:right}div{overflow:auto;background:white;border:1px solid #dbe6eb;border-radius:12px}',
    'table{border-collapse:collapse;width:100%;white-space:nowrap}td,th{padding:10px;text-align:right;border-bottom:1px solid #e9eef0}th{background:#e5eff0}td:first-child,th:first-child{text-align:left}',
    'span{display:block;min-width:55px;padding:3px 6px;background:linear-gradient(90deg,#a7eadb var(--w),#f3f6f7 var(--w))}tr:hover{background:#f4fcf9}</style>',
    '<b>AMP / MODEL EVALUATION</b><h1>失败现场恢复对照</h1>',
    '<p>每格为恢复成功题数 / 评测题数。仅统计接手后的动作。查询参数也消耗轮数。无调用列排除运行异常，包含只查询参数的任务。</p>']
  for (const group of groups) {
    const records=results.filter(r=>r.group===group)
    html.push('<h2><a href="./'+encodeURIComponent(group)+'.html">逐题轨迹 →</a>'+esc(group)+'</h2>',
      table(['模型','披露策略','总计',...domains,'参数查询','调用接受 / 尝试','无调用','异常'],
        records.map(r=>[esc(r.model),esc(r.strategy),rate(r),...domains.map(d=>rate(r.domains[d])),
          r.lookups,r.accepted+' / '+r.calls,r.noCall,r.errors])))
  }
  if (contrasts.length) html.push('<h2>跨数据集变化</h2><p>共同领域等权平均，差值按后组减前组计算，单位为百分点。</p>',
    table(['组合','数据集','前组','后组','差值',...domains],contrasts.map(c=>{
      const a=byDir.get(c.left),b=byDir.get(c.right)
      return [label(a),esc(a.group+' → '+b.group),pct(c.leftMacro),pct(c.rightMacro),pp(c.macroDelta),
        ...domains.map(d=>c.domainDelta[d]==null?'—':pp(c.domainDelta[d]))]
    })))
  if (pairs.length) html.push('<h2>同题配对</h2><p>异常题保留在分母，另列异常题数。</p>',
    table(['数据集','左组','右组','均通过','仅左通过','仅右通过','均未通过','异常题'],pairs.map(p=>{
      const a=byDir.get(p.left),b=byDir.get(p.right)
      return [esc(a.group),label(a),label(b),p.both,p.leftOnly,p.rightOnly,p.neither,p.errors]
    })))
  return html.join('')+'</html>'
}
