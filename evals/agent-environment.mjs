import {session} from './agent-disclosure.mjs'
import {createInterface} from 'node:readline'

// The caller keeps reset, evaluate and trace on the evaluator side.
export function environment(domain,instruction,createDriver,options={}) {
  const {mode='progressive',distractors=true,limit=12}=options
  let driver,tools,turns,status,history
  let busy=false,disposed=true
  function close() {
    if (busy) throw Error('BUSY')
    if (disposed) return
    disposed=true
    driver?.close?.()
    if (status==='running') status='closed'
  }
  function reset() {
    close()
    tools=session(domain,{mode,distractors,limit})
    driver=createDriver()
    disposed=false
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
    return driver.call(name,structuredClone(args))
  }
  function step(msg) {
    if (busy) return {ok:false,code:'BUSY',done:false}
    if (status!=='running') return {ok:false,code:'CLOSED',done:true}
    const request=structuredClone(msg)
    turns++
    busy=true
    function finish({outcome,...result}) {
      if (outcome) status=outcome
      if (turns===limit&&status==='running') status='budget_exhausted'
      const response={...result,done:status!=='running'}
      history.push(structuredClone({turn:turns,request,response}))
      busy=false
      if (response.done) close()
      return structuredClone(response)
    }
    const failed=()=>finish({ok:false,code:'EXECUTION_ERROR',outcome:'execution_error'})
    let result
    try {result=handle(request)} catch {return failed()}
    return result instanceof Promise?result.then(finish,failed):finish(result)
  }
  const evaluate=()=>({...driver.metrics?.(),...tools.metrics(),status,turns})
  // Reopen the tool catalog at takeover without resetting driver state or turns.
  function handoff(mode) {
    if (busy||status!=='running') throw Error('INVALID_HANDOFF')
    tools=session(domain,{mode,distractors,limit})
    return {instruction,tools:tools.list(),limit,history:structuredClone(history),remaining:limit-turns}
  }
  const initial=reset()
  return {initial,reset,close,handoff,listTools:()=>tools.list(),describeTool:name=>step({op:'describe',name}),
    step,evaluate,score:evaluate,trace:()=>structuredClone(history)}
}

export async function serve(env) {
  console.log(JSON.stringify(env.initial))
  for await (const line of createInterface({input:process.stdin})) {
    let request
    try {request=JSON.parse(line)} catch {request=null}
    const response=await env.step(request)
    console.log(JSON.stringify(response))
    if (response.done) break
  }
  env.close()
  const score=env.evaluate()
  console.error(JSON.stringify(score))
  if (score.status!=='passed') process.exitCode=1
}
