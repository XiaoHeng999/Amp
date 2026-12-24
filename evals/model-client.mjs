// Minimal non-streaming Chat Completions transport. Provider bodies and keys stay out of reports.
export function modelClient({baseURL,model,apiKey,timeoutMs=60000,maxTokens=512,toolChoice='auto'}) {
  let url
  try {url=new URL(baseURL)} catch {throw Error('INVALID_ENDPOINT')}
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if (url.username||url.password||url.search||url.hash||
      !(url.protocol==='https:'||local&&url.protocol==='http:')) throw Error('INVALID_ENDPOINT')
  if (!['auto','required'].includes(toolChoice)) throw Error('INVALID_TOOL_CHOICE')
  if (typeof model!=='string'||!model.trim()||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>600000||
      !Number.isSafeInteger(maxTokens)||maxTokens<1) throw Error('INVALID_MODEL_CONFIG')
  url.pathname=url.pathname.replace(/\/+$/,'')+'/chat/completions'
  const headers={'Content-Type':'application/json'}
  if (apiKey) headers.Authorization='Bearer '+apiKey
  return async function complete(messages,tools) {
    const started=performance.now()
    const signal=AbortSignal.timeout(timeoutMs)
    let response,data
    try {
      response=await fetch(url,{method:'POST',headers,signal,redirect:'error',
        body:JSON.stringify({model,messages,tools,tool_choice:toolChoice,stream:false,temperature:0,max_tokens:maxTokens})})
      if (response.ok) data=await response.json()
      else await response.body?.cancel()
    } catch {
      throw Error(signal.aborted?'MODEL_TIMEOUT':response?'MODEL_INVALID_JSON':'MODEL_NETWORK_ERROR')
    }
    if (!response.ok) throw Error('MODEL_HTTP_'+response.status)
    const choice=data?.choices?.[0],message=choice?.message
    if (choice?.finish_reason==='length') throw Error('MODEL_TRUNCATED')
    if (message?.role!=='assistant'||!Array.isArray(message.tool_calls??[])) throw Error('MODEL_INVALID_RESPONSE')
    const seen=new Set()
    const calls=(message.tool_calls??[]).map(call=>{
      const fn=call?.function
      if (call?.type!=='function'||typeof call.id!=='string'||!call.id||seen.has(call.id)||
          typeof fn?.name!=='string'||!fn.name||typeof fn.arguments!=='string') throw Error('MODEL_INVALID_CALL')
      seen.add(call.id)
      return {id:call.id,type:'function',function:{name:fn.name,arguments:fn.arguments}}
    })
    const tokens=name=>Number.isSafeInteger(data.usage?.[name])&&data.usage[name]>=0?data.usage[name]:null
    return {calls,usage:{prompt:tokens('prompt_tokens'),completion:tokens('completion_tokens'),
      latencyMs:Math.round(performance.now()-started)}}
  }
}
