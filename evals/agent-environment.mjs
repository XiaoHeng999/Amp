import {session} from './agent-disclosure.mjs'
import {createInterface} from 'node:readline'

// The caller keeps reset, evaluate and trace on the evaluator side.
export function environment(domain,instruction,createDriver,options={}) {
  const {mode='progressive',distractors=true,limit=12}=options
  let driver,tools,turns,status,history
  function reset() {
    tools=session(domain,{mode,distractors,limit})
    driver=createDriver()
    turns=0
    status='running'
    history=[]
    return {instruction,tools:tools.list(),limit}
  }
  function handle(msg) {
    if (msg?.op==='describe') return tools.describe(msg.name)
    if (msg?.op!=='call') return {ok:false,code:'UNKNOWN_OPERATION'}
    const {name,args}=msg
    const checked=tools.check(name,args)
    if (!checked.ok) return checked
    const {outcome,...response}=driver.call(name,structuredClone(args))
    if (outcome) status=outcome
    return response
  }
  function step(request) {
    if (status!=='running') return {ok:false,code:'CLOSED',done:true}
    turns++
    let result
    try {result=handle(request)}
    catch {
      status='execution_error'
      result={ok:false,code:'EXECUTION_ERROR'}
    }
    if (turns===limit&&status==='running') status='budget_exhausted'
    const response={...result,done:status!=='running'}
    history.push(structuredClone({turn:turns,request,response}))
    return structuredClone(response)
  }
  const evaluate=()=>({...driver.metrics?.(),...tools.metrics(),status,turns})
  const initial=reset()
  return {initial,reset,listTools:()=>tools.list(),describeTool:name=>step({op:'describe',name}),
    step,evaluate,score:evaluate,trace:()=>structuredClone(history)}
}

export async function serve(env) {
  console.log(JSON.stringify(env.initial))
  for await (const line of createInterface({input:process.stdin})) {
    let request
    try {request=JSON.parse(line)} catch {request=null}
    const response=env.step(request)
    console.log(JSON.stringify(response))
    if (response.done) break
  }
  const score=env.evaluate()
  console.error(JSON.stringify(score))
  if (score.status!=='passed') process.exitCode=1
}
