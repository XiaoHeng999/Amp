import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {modelClient} from './model-client.mjs'

async function provider(t,handler) {
  const server=createServer(handler).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  return {baseURL:'http://127.0.0.1:'+server.address().port+'/v1/',model:'fixture',apiKey:'private'}
}
test('send tool schemas, retain only calls and usage',async t=>{
  const config=await provider(t,async(req,res)=>{
    let body=''
    for await (const chunk of req) body+=chunk
    assert.equal(req.url,'/v1/chat/completions')
    assert.equal(req.headers.authorization,'Bearer private')
    assert.equal(JSON.parse(body).model,'fixture')
    assert.equal(JSON.parse(body).tool_choice,'required')
    res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'omitted',
      tool_calls:[{id:'one',type:'function',function:{name:'run_tests',arguments:'{}'}}]}}],
      usage:{prompt_tokens:2,completion_tokens:3}}))
  })
  const r=await modelClient({...config,toolChoice:"required"})([],[])
  assert.equal(r.calls[0].function.name,'run_tests')
  assert.equal(r.usage.prompt,2)
  assert.ok(!JSON.stringify(r).includes('omitted'))
})
test('HTTP error bodies, redirects and invalid payloads are never echoed',async t=>{
  for (const [status,reason] of [[401,'HTTP_401'],[302,'NETWORK_ERROR'],[200,'INVALID_JSON']]) {
    const c=await provider(t,(_,res)=>{res.writeHead(status,{location:'/next'});res.end('private')})
    await assert.rejects(modelClient(c)([],[]),{message:'MODEL_'+reason})
  }
  assert.throws(()=>modelClient({baseURL:'http://example.com/v1',model:'m'}),/INVALID_ENDPOINT/)
})
test('stalled model expires without retry',async t=>{
  const c=await provider(t,()=>{})
  await assert.rejects(modelClient({...c,timeoutMs:30})([],[]),/MODEL_TIMEOUT/)
})
