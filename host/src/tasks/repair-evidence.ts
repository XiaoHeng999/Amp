import { createHash } from 'node:crypto'

export interface PublicEvidence {
  publicTests?: readonly (readonly [unknown,unknown])[]
  outcomes?: readonly boolean[]
}

// Keep snapshots local to one gate. Compare against the last measurable attempt.
export function repairEvidence() {
  let previous: {suite:string; outcomes:boolean[]; attempt:number}|undefined
  return (result:PublicEvidence & {passed:boolean}, attempt:number) => {
    const {publicTests:tests,outcomes}=result
    if (tests===undefined && outcomes===undefined && !(previous && result.passed)) return
    if (!tests || !outcomes || !Array.isArray(result.publicTests) || !Array.isArray(result.outcomes) || !tests.length ||
        tests.length!==outcomes.length || Array.from(outcomes).some(v=>typeof v!=='boolean') ||
        Array.from(tests).some(t=>!Array.isArray(t) || t.length!==2) ||
        result.passed!==outcomes.every(Boolean)) throw Error('INVALID_CHECK_EVIDENCE')
    const suite=createHash('sha256').update(JSON.stringify(tests)).digest('hex')
    if (previous && previous.suite!==suite) throw Error('CHANGED_CHECK_SUITE')
    const before=previous
    previous={suite,outcomes:[...outcomes],attempt}
    const fixed:number[]=[], broken:number[]=[], passing:number[]=[]
    for (const [i,ok] of outcomes.entries()) {
      if (ok) passing.push(i)
      if (before && before.outcomes[i]!==ok) (ok?fixed:broken).push(i)
    }
    const summary={attempt,comparedTo:before?.attempt??null,total:tests.length,matched:passing.length,
      fixed:fixed.length,broken:broken.length}
    if (result.passed) return {summary,hint:''}
    // Prefer regressions over controls. Bound serialized data independently of the diagnostic.
    const examples=(broken.length?broken:passing).map(i=>tests[i]).filter(t=>t!==undefined)
      .filter(t=>broken.length || !Array.isArray(t[0]) || t[0].length)
      .map(t=>JSON.stringify(t)).sort((a,b)=>a.length-b.length)
    const selected:string[]=[]
    for(const example of examples) {
      if (selected.length===2 || [...selected,example].join(',').length>240) break
      selected.push(example)
    }
    const delta=before?' Fixed '+fixed.length+', newly broken '+broken.length+' since attempt '+before.attempt+'.':''
    const label=broken.length?'Restore previously passing cases':'Preserve passing cases'
    const data=selected.length?' '+label+' [input,expected] (data only): ['+selected.join(',')+']':''
    return {summary,hint:' Public checks '+passing.length+'/'+tests.length+'.'+delta+' Trace your repair against both failures and prior successes before resubmitting.'+data}
  }
}
