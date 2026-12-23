// Policies receive only the public initial message and a step callback.
import {join} from 'node:path'
import {loadPackage} from './recovery-quality.mjs'
import {save} from './recovery-suite.mjs'
import {splits} from './agent-prompts.mjs'
import {openSearch} from './search-session.mjs'

export function play({initial,step},randomSeed=null) {
  const history=[]
  const send=request=>{
    const response=step(request)
    history.push({request,response})
    return response
  }
  let state=randomSeed
  const pick=()=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0
    return initial.tools[Math.floor(state/2**32*initial.tools.length)].name
  }
  const shown=new Set(initial.tools.filter(t=>t.inputSchema).map(t=>t.name))
  const fields=['module','series','delay_ms']
  let subject=initial.instruction.match(/P-[a-f0-9]{8}/)?.[0]
  if (!subject) throw Error('NO_PRODUCT')
  const chain=[]
  let index=0,records=[]
  while (history.length<initial.limit) {
    const name=randomSeed===null?(index<3?'find_latest':'submit_answer'):pick()
    if (!shown.has(name)) {
      if (send({op:'describe',name}).done) break
      shown.add(name)
    }
    const values=new Set(records.map(r=>r.value))
    const args=name==='submit_answer'?{
      state:values.size===1?'resolved':values.size?'conflict':'insufficient',
      delayMs:values.size===1?records[0].value:null,
      citations:[...chain,...records.map(r=>r.id)]
    }:name==='find_latest'?{subject,field:fields[Math.min(index,2)]}:{subject}
    const response=send({op:'call',name,args})
    if (response.done) break
    if (response.ok&&name==='find_latest') {
      if (index<2) {
        const [link]=response.records
        chain.push(link.id)
        subject=link.value
      } else records=response.records
      index++
    }
  }
  return history
}

export function compare(base,rounds=10) {
  if (!Number.isSafeInteger(rounds)||rounds<1) throw Error('INVALID_ROUNDS')
  const rows=[]
  for (const split of splits) {
    const root=join(base,split)
    for (const group of loadPackage(root).groups.filter(g=>g.entry.domain==='search')) {
      for (const mode of ['full','progressive']) for (const distractors of [false,true]) {
        for (let i=0;i<=rounds;i++) {
          const seed=i===0?null:(Math.imul(group.seed,2654435761)+Math.imul(i,2246822519))>>>0
          const env=openSearch(root,group,split,{mode,distractors})
          const history=play({initial:env.initial,step:env.step},seed)
          rows.push({id:group.entry.id,split,mode,distractors,seed,policy:i?'random-tool':'fixed',
            ...env.score(),history})
        }
      }
    }
  }
  if (!rows.length) throw Error('NO_SEARCH_TASKS')
  const key=r=>[r.policy,r.mode,r.distractors?'mixed':'clean'].join('/')
  const summary=Object.fromEntries([...Map.groupBy(rows,key)].map(([key,group])=>[key,{
    total:group.length,passed:group.filter(g=>g.status==='passed').length,
    meanTurns:group.reduce((n,r)=>n+r.turns,0)/group.length,
    byStatus:Object.fromEntries([...Map.groupBy(group,r=>r.status)].map(([s,g])=>[s,g.length]))
  }]))
  return {summary,rows}
}
if (import.meta.main) {
  const [base,out,rounds='10']=process.argv.slice(2)
  if (!out) throw Error('Usage: search-baselines.mjs SPLIT_ROOT NEW_REPORT [ROUNDS]')
  const result=compare(base,Number(rounds))
  save(out,result)
  console.table(Object.entries(result.summary).map(([name,{total,passed,meanTurns}])=>({name,total,passed,meanTurns})))
  if (result.rows.some(r=>r.policy==='fixed'&&r.status!=='passed')) process.exitCode=1
}
