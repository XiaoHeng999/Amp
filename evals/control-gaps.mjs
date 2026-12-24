import {analyzeRun} from './control-metrics.mjs'
import {classify} from './control-failures.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {save} from './recovery-suite.mjs'

export function gaps(reports) {
  const runs=[],groups=new Map(),tasks=new Set(),seen=new Set()
  for (const {dataset,episodes,inference,release,rows} of reports) {
    if (!inference?.model||seen.has(episodes)||dataset!==reports[0].dataset) throw Error('INVALID_GAP_INPUT')
    seen.add(episodes)
    const source={dataset,episodes,inference,release}
    const run={...source,total:rows.length,passed:0,excluded:0,noAction:0}
    runs.push(run)
    for (const row of rows) {
      tasks.add(row.key)
      const f=classify(row,source)
      if (!f) {run.passed++;continue}
      if (f.excluded&&f.excluded!=='no_action') {run.excluded++;continue}
      if (f.excluded) run.noAction++
      const events=f.events?.filter(e=>!['CLOSED','BUDGET_EXHAUSTED'].includes(e.code))??[]
      if (!events.length) events.push({category:f.excluded??f.category,code:f.stop,tool:null})
      for (const [index,event] of events.entries()) {
        const {category,code,tool,turn}=event
        const action=f.actions?.find(a=>a.turn===turn)
        const fields=[...new Set((action?.response.errors??[]).map(e=>e.instancePath?.split('/')[1]).filter(Boolean))].sort()
        const pattern={domain:f.domain,category,code,tool,fields}
        const id=fingerprint(pattern)
        if (!groups.has(id)) groups.set(id,{id,...pattern,hits:[]})
        groups.get(id).hits.push({task:f.taskKey,failure:f.key,episodes,turn:turn??null,first:index===0})
      }
    }
  }
  if (!runs.length) throw Error('EMPTY_INPUT')
  const patterns=[...groups.values()].map(g=>({...g,occurrences:g.hits.length,
    tasks:new Set(g.hits.map(h=>h.task)).size,failures:new Set(g.hits.map(h=>h.failure)).size,
    first:g.hits.filter(h=>h.first).length})).sort((a,b)=>b.tasks-a.tasks||b.first-a.first||a.id.localeCompare(b.id))
  return {version:'amp.gaps.v1',tasks:tasks.size,runs,patterns}
}

export function requireGap(report,domain,tool,code,field) {
  const pattern=report.patterns.find(p=>p.domain===domain&&p.tool===tool&&p.code===code&&(!field||p.fields.includes(field)))
  if (report.version!=='amp.gaps.v1'||!pattern?.hits.length) throw Error('MISSING_GAP '+code)
  return pattern.id
}

if (import.meta.main) {
  const [input,out,...roots]=process.argv.slice(2)
  const report=gaps(roots.map(root=>analyzeRun(input,root)))
  save(out,report)
  console.table(report.patterns.map(({domain,tool,code,fields,tasks,first,occurrences})=>
    ({domain,tool,code,fields:fields.join(),tasks,first,occurrences})))
}
