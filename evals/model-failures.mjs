import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {inspectRun} from './agent-release.mjs'
import {diagnose} from './model-diagnostics.mjs'
import {attribute} from './agent-attribution.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
const count=(rows,key)=>Object.fromEntries([...Map.groupBy(rows,key)].map(([k,g])=>[k,g.length]))
const eligible=new Set(['budget_exhausted','wrong_answer','missing_evidence','no_tool_call','rejected_loop'])

export function extract(row,source) {
  if (row.passed) return null
  const {stop,loops}=diagnose(row)
  const {id,domain,split,initial,history,score,provenance}=row
  const events=attribute(row).events.filter(e=>e.code!=='CLOSED')
  const key=fingerprint([source,id])
  if (!eligible.has(stop)||!history.length||events.some(e=>e.category==='environment'))
    return {key,id,domain,source,stop,excluded:true,empty:!history.length}
  return {version:'amp.failure.v1',key,id,domain,split,source,provenance,stop,
    initial,history,score,loops,events,firstFeedback:events[0]?.turn??null}
}

export function collectFailures(roots,out) {
  const seen=new Set(),records=[],excluded=[]
  let total=0,passed=0
  for (const root of roots) for (const result of read(join(root,'comparison.json'))) {
    const {name,model,mode,toolChoice='auto',disclosure='catalog',stopRejectedLoops=false}=result
    if (!/^\w[\w-]*$/.test(name)||!['full','progressive'].includes(mode)) throw Error('INVALID_RUN')
    const dir=join(root,name+'-'+mode)
    const {rows,manifest}=inspectRun(dir)
    const info=read(join(dir,'inference.json'))
    const source={name,model,mode,toolChoice,disclosure,stopRejectedLoops,sha256:manifest.sha256}
    if (manifest.policy!==name||manifest.mode!==mode||info.model!==model||info.name!==name||info.mode!==mode||
        (info.toolChoice??'auto')!==toolChoice||(info.disclosure??'catalog')!==disclosure||
        (info.stopRejectedLoops??false)!==stopRejectedLoops) throw Error('CONFIG_MISMATCH')
    if (seen.has(manifest.sha256)) throw Error('DUPLICATE_RUN')
    seen.add(manifest.sha256)
    for (const row of rows) {
      total++
      const sample=extract(row,source)
      if (!sample) passed++
      else if (sample.excluded) excluded.push(sample)
      else records.push(sample)
    }
  }
  if (!total) throw Error('EMPTY_RUN')
  const text=records.map(r=>JSON.stringify(r)+'\n').join('')
  const summary={version:'amp.failure.v1',total,passed,retained:records.length,excluded:excluded.length,
    byStop:count(records,r=>r.stop),byDomain:count(records,r=>r.domain),
    withLoops:records.filter(r=>r.loops.length).length,sha256:digest(text)}
  mkdirSync(out)
  writeFileSync(join(out,'failures.jsonl'),text,{flag:'wx'})
  save(join(out,'excluded.json'),excluded)
  save(join(out,'summary.json'),summary)
  return summary
}
if (import.meta.main) console.log(collectFailures(process.argv.slice(3),process.argv[2]))
