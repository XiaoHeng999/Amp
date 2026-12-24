import {join} from 'node:path'
import {analyzeRun} from './control-metrics.mjs'
import {cycles} from './model-loops.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {writeBatch} from './model-pairs.mjs'
import {save} from './recovery-suite.mjs'

const count=(rows,fn)=>Object.fromEntries([...Map.groupBy(rows,fn)].map(([k,g])=>[k,g.length]))

export function classify(row,source) {
  if (row.passed) return null
  const {key:taskKey,id,domain,split,failedTurn,history,events,score,error}=row
  const actions=history.slice(failedTurn)
  const stop=row.stop??error?.code??score?.status??'unknown'
  const key=fingerprint([source.dataset,source.episodes,taskKey])
  const base={key,taskKey,id,domain,split,source,stop}
  const environment=events.find(e=>e.category==='environment')
  if (error||environment||!actions.length)
    return {...base,excluded:error?.stage??(environment?'environment':'no_action'),detail:error?.code??environment?.code??stop}
  const loops=cycles(actions).map(l=>({...l,first:l.first+failedTurn,last:l.last+failedTurn}))
  const feedback=events.filter(e=>e.turn>failedTurn&&!['CLOSED','BUDGET_EXHAUSTED'].includes(e.code))
  const category=feedback[0]?.category??(loops.length?'loop':stop==='budget_exhausted'?'budget':'early_stop')
  return {...base,version:'amp.control.failure.v1',category,firstFeedback:feedback[0]??null,
    failedTurn,context:history.slice(0,failedTurn),actions,events,loops,score}
}

export function extractRun(input,run,out) {
  const {dataset,episodes,inference,release,rows}=analyzeRun(input,run)
  if (!inference?.model) throw Error('EXPECTED_MODEL_RUN')
  const source={dataset,episodes,inference,release}
  const all=rows.map(r=>classify(r,source)).filter(Boolean)
  const retained=all.filter(r=>!r.excluded),excluded=all.filter(r=>r.excluded)
  const report=writeBatch(out,'failures','amp.control.failure.v1',retained,{
    source,total:rows.length,passed:rows.length-all.length,excluded:excluded.length,
    exclusions:count(excluded,r=>r.excluded),byStop:count(all,r=>r.stop),
    retainedByDomain:count(retained,r=>r.domain),byCategory:count(retained,r=>r.category),
    withLoops:retained.filter(r=>r.loops.length).length})
  save(join(out,'excluded.json'),excluded)
  return report
}
if (import.meta.main) console.log(extractRun(...process.argv.slice(2)))
