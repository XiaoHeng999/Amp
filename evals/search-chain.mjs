import {designEvidence,conclude} from './evidence-recovery.mjs'
import {searchEnvironment} from './search-session.mjs'
import {staleSubject} from './model-divergence.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {writeBatch} from './model-pairs.mjs'

const fields=['module','series','delay_ms']
export function designChain(seed,hop,trap) {
  if (!Number.isSafeInteger(seed)||seed<0||![2,3].includes(hop)||typeof trap!=='boolean') throw Error('INVALID_CHAIN')
  const {docs,answer,product,part,series}=designEvidence(seed)
  const required=fields.map((field,i)=>({field,subject:[product,part,series][i]}))
  const index=hop-1
  const subject=required[index-1].subject
  const add=(subject,field,value)=>docs.push({id:fingerprint([seed,subject,field]).slice(0,8),
    subject,field,value,revision:8,active:true})
  if (trap) {
    const alt='S-'+fingerprint([seed,'alt']).slice(0,8)
    if (hop===2) add(subject,'series',alt)
    add(hop===2?alt:subject,'delay_ms',61+seed%10)
  }
  if (new Set(docs.map(d=>d.id)).size!==docs.length) throw Error('ID_COLLISION')
  const instruction=`从 ${product} 沿模块、系列查找延迟毫秒数，每次用上一步返回的值作为查询主体。按跳引用最新有效记录，同跳按编号排序。冲突或缺失时不给数值。`
  return {instruction,docs,required,answer}
}

function run({initial,step},hop,policy) {
  const call=(name,args)=>step({op:'call',name,args}).records
  const find=(subject,field)=>call('find_latest',{subject,field})
  let subject=initial.instruction.match(/P-[a-f0-9]{8}/)[0],previous
  const citations=[]
  let records=[]
  for (const [i,field] of fields.entries()) {
    if (i+1===hop&&policy!=='direct') {
      records=find(previous,field)
      if (policy==='recover') records=find(subject,field)
    } else records=find(subject,field)
    if (i===2||!records.length) break
    citations.push(records[0].id)
    previous=subject
    subject=records[0].value
  }
  call('submit_answer',conclude(citations,records))
}

export function challenge(seed,hop,trap) {
  const task=designChain(seed,hop,trap)
  const {instruction,docs,required,answer}=task
  const key=fingerprint([seed,hop,trap,task])
  const trials=['direct','stale','recover'].map(policy=>{
    const env=searchEnvironment(instruction,docs,required,answer,{mode:'full'})
    run(env,hop,policy)
    const history=env.trace(),score=env.score()
    if (score.status!==(policy==='stale'?'missing_evidence':'passed')||
        history.some(h=>!h.response.ok)||
        (staleSubject(history)?.turn??null)!==(policy==='direct'?null:hop)) throw Error('CONTROL_FAILED')
    return {policy,history,score}
  })
  return {version:'amp.chain.v1',key,seed,hop,trap,task,trials}
}

export function generateChains(out,n=12) {
  const count=Number(n)
  if (!Number.isSafeInteger(count)||count<1) throw Error('INVALID_COUNT')
  const rows=[]
  for (let i=0;i<count;i++) for (const hop of [2,3]) for (const trap of [false,true])
    rows.push(challenge(90000+i,hop,trap))
  return writeBatch(out,'chains','amp.chain.v1',rows,{seeds:count,trials:rows.length*3})
}
if (import.meta.main) console.log(generateChains(...process.argv.slice(2)))
