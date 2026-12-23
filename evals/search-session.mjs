// Local JSONL protocol. The policy receives only the initial message and per-turn observations.
import {createInterface} from 'node:readline'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {session} from './agent-disclosure.mjs'
import {render} from './agent-prompts.mjs'
import {latest} from './evidence-recovery.mjs'
import {digest} from './read-dataset.mjs'
import {loadPackage} from './recovery-quality.mjs'

export function openSearch(root,group,split,{mode='progressive',distractors=true,limit=12}={}) {
  const {entry,runs}=group
  if (entry.domain!=='search'||!entry.task.id.startsWith('evidence-')) throw Error('UNSUPPORTED_TASK')
  const docs=Object.entries(entry.files).map(([file,hash])=>{
    const bytes=readFileSync(join(root,'public',entry.id,file))
    if (digest(bytes)!==hash) throw Error('SOURCE_CHANGED')
    return JSON.parse(bytes.toString())
  })
  const tools=session('search_live',{mode,distractors,limit})
  const initial={instruction:render(entry,split),tools:tools.list(),limit}
  const queries=new Set()
  const key=({subject,field})=>JSON.stringify([subject,field])
  const reference=runs[0].oracle.expected
  const answer=reference.at(-1).observation
  let turns=0,status='running'
  function handle(msg) {
    if (msg?.op==='describe') return tools.describe(msg.name)
    if (msg?.op!=='call') return {ok:false,code:'UNKNOWN_OPERATION'}
    const {name,args}=msg
    const result=tools.check(name,args)
    if (!result.ok) return result
    if (name==='find_latest') {
      queries.add(key(args))
      return {ok:true,records:structuredClone(latest(docs,args.subject,args.field))}
    }
    const complete=reference.slice(0,-1).every(r=>queries.has(key(r.args)))
    status=!complete?'missing_evidence':!isDeepStrictEqual(args,answer)?'wrong_answer':'passed'
    return {ok:true,submitted:true}
  }
  function step(msg) {
    if (status!=='running') return {ok:false,code:'CLOSED',done:true}
    turns++
    const result=handle(msg)
    if (turns===limit&&status==='running') status='budget_exhausted'
    return {...result,done:status!=='running'}
  }
  return {initial,step,score:()=>({status,turns,uniqueQueries:queries.size,...tools.metrics()})}
}

if (import.meta.main) {
  const [base,split,id,mode='progressive']=process.argv.slice(2)
  if (!['dev','test','confirm'].includes(split)||!id) throw Error('Usage: search-session.mjs SPLIT_ROOT SPLIT ID [MODE]')
  const root=join(base,split)
  const group=loadPackage(root).groups.find(g=>g.entry.id===id)
  if (!group) throw Error('UNKNOWN_TASK')
  const env=openSearch(root,group,split,{mode})
  console.log(JSON.stringify(env.initial))
  for await (const line of createInterface({input:process.stdin})) {
    let request
    try {request=JSON.parse(line)} catch {request=null}
    const response=env.step(request)
    console.log(JSON.stringify(response))
    if (response.done) break
  }
  const score=env.score()
  console.error(JSON.stringify(score))
  if (score.status!=='passed') process.exitCode=1
}
