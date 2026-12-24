// Local JSONL protocol. The policy receives only the initial message and per-turn observations.
import {environment,serve} from './agent-environment.mjs'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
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
  const reference=runs[0].oracle.expected
  const answer=reference.at(-1).observation
  return searchEnvironment(render(entry,split),docs,reference.slice(0,-1).map(r=>r.args),answer,{mode,distractors,limit})
}

export function searchEnvironment(instruction,docs,required,answer,options) {
  const key=({subject,field})=>JSON.stringify([subject,field])
  return environment('search_live',instruction,()=>{
    const queries=new Set()
    return {
      metrics:()=>({uniqueQueries:queries.size}),
      call(name,args) {
        if (name==='find_latest') {
          queries.add(key(args))
          return {ok:true,records:latest(docs,args.subject,args.field)}
        }
        const complete=required.every(args=>queries.has(key(args)))
        const outcome=!complete?'missing_evidence':!isDeepStrictEqual(args,answer)?'wrong_answer':'passed'
        return {ok:true,submitted:true,outcome}
      }
    }
  },options)
}

if (import.meta.main) {
  const [base,split,id,mode='progressive']=process.argv.slice(2)
  if (!['dev','test','confirm'].includes(split)||!id) throw Error('Usage: search-session.mjs SPLIT_ROOT SPLIT ID [MODE]')
  const root=join(base,split)
  const group=loadPackage(root).groups.find(g=>g.entry.id===id)
  if (!group) throw Error('UNKNOWN_TASK')
  const env=openSearch(root,group,split,{mode})
  await serve(env)
}
