import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

export function failures(history) {
  let patched=false
  const events=[]
  for (const [index,{request,response}] of history.entries()) {
    if (response.ok===false) events.push([index+1,response.code??'REJECTED'])
    else if (request.op==='call') {
      if (request.name==='patch_module') patched=true
      if (request.name==='restore_module') patched=false
      if (patched&&request.name==='run_tests'&&response.passed===false)
        events.push([index+1,'PATCH_TEST_FAILED'])
    }
  }
  return events
}

export function render(root) {
  const {policy,mode,rows,overall}=read(join(root,'summary.json'))
  const cards=rows.map(row=>{
    if (!/^[\w-]+$/.test(row.id)) throw Error('INVALID_ID')
    const episode=row.score?read(join(root,row.id,'episode.json')):{history:[]}
    const errors=failures(episode.history)
    const status=!row.passed?'失败':row.score?.decision==='refused'?'正确拒绝':errors.length?'恢复后通过':'通过'
    const label=[row.split,row.id,status,(row.score?.turns??0)+' 轮',row.error,
      ...errors.map(([i,code])=>'第 '+i+' 轮 '+code)].filter(Boolean).join(' · ')
    return `<details><summary>${escape(label)}</summary><pre>${escape(JSON.stringify(episode,null,2))}</pre></details>`
  })
  return `<!doctype html><html lang="zh"><meta charset="utf-8"><title>Amp 交互评测</title>
<style>body{max-width:960px;margin:3em auto;font:16px/1.6 system-ui;color:#20324b}
summary,input{padding:.7em;cursor:pointer}details{border-bottom:1px solid #ddd}
pre{background:#f4f6fa;padding:1em;white-space:pre-wrap;overflow-wrap:anywhere}</style>
<h1>Amp 交互评测</h1><p>${escape(policy)} · ${escape(mode)} · 通过 ${escape(overall.passed)}/${escape(overall.total)} · ${escape(overall.turns)} 轮</p>
<label>筛选 <input placeholder="任务、分组、状态或错误码"></label>
${cards.join('\n')}
<script>document.querySelector('input').oninput=e=>{
for(const card of document.querySelectorAll('details'))
card.hidden=!card.querySelector('summary').textContent.toLowerCase().includes(e.target.value.trim().toLowerCase())
}</script></html>`
}

if (import.meta.main) {
  const root=process.argv[2]
  writeFileSync(join(root,'index.html'),render(root),{flag:'wx'})
}
