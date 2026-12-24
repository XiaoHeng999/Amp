import {isDeepStrictEqual as equal} from 'node:util'
import {readBatch,writeBatch} from './model-pairs.mjs'

const calls=row=>row.history.filter(h=>h.request.op==='call')
function compare(actual,expected) {
  for (let i=0;i<Math.max(actual.length,expected.length);i++) {
    const a=actual[i],b=expected[i]
    if (equal(a?.request,b?.request)) continue
    const kind=!a?'missing_call':!b?'extra_call':a.request.name!==b.request.name?'tool':'arguments'
    return {kind,index:i+1,turn:a?.turn??null,referenceTurn:b?.turn??null,
      actual:a?.request??null,expected:b?.request??null}
  }
  return null
}

// Only flag reuse when an accepted lookup actually returned the next subject.
export function staleSubject(history) {
  let link
  for (const {turn,request,response} of history) {
    if (request.op!=='call'||request.name!=='find_latest'||!response.ok) continue
    const {subject,field}=request.args
    if (link&&field===link.next&&subject===link.subject&&subject!==link.value)
      return {turn,from:link.turn,field,subject,expected:link.value}
    const next={module:'series',series:'delay_ms'}[field]
    link=next&&response.records?.length===1?{turn,next,subject,value:response.records[0].value}:null
  }
  return null
}

export function analyze({key,failure,reference}) {
  const {id,domain,history,stop}=failure
  const rejected=history.find(h=>h.response.ok===false)
  return {version:'amp.divergence.v1',key,id,domain,stop,
    crossMode:failure.source.mode!==reference.mode,
    divergence:compare(calls(failure),calls(reference)),
    firstRejection:rejected?{turn:rejected.turn,code:rejected.response.code}:null,
    staleSubject:domain==='search'?staleSubject(history):null}
}

if (import.meta.main) {
  const [input,out]=process.argv.slice(2)
  const rows=readBatch(input,'pairs','amp.pair.v1').map(analyze)
  const groups=Map.groupBy(rows,r=>r.divergence?.kind??'same')
  console.log(writeBatch(out,'divergences','amp.divergence.v1',rows,{
    byDifference:Object.fromEntries([...groups].map(([k,g])=>[k,g.length])),
    rejected:rows.filter(r=>r.firstRejection).length,stale:rows.filter(r=>r.staleSubject).length}))
}
