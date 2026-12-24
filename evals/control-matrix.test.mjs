import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {searchCase} from './search-gap.mjs'
import {writeBatch} from './model-pairs.mjs'
import {gapVersion} from './gap-session.mjs'
import {compare} from './control-comparison.mjs'
import {matrix,plan} from './control-matrix.mjs'

const clients=['m1','m2'].map(name=>({name,model:name,baseURL:'http://127.0.0.1:1/v1'}))
const config={clients,strategies:['full','progressive','preview'],datasets:[{name:'dev'},{name:'test'}]}
test('preflight the full experiment before executing',()=>{
  assert.equal(plan(config).length,12)
  for (const patch of [{clients:[]},{clients:[clients[0],clients[0]]},{strategies:['a']},
    {datasets:[{name:'../outside'}]},{strategies:['full','full']}]) assert.throws(()=>plan({...config,...patch}))
})
test('two model clients run each strategy against the same task without recording endpoints',async t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-matrix-'))
  const seen=[]
  const server=createServer(async(req,res)=>{
    let text=''
    for await (const chunk of req) text+=chunk
    const {model,tools}=JSON.parse(text)
    seen.push([model,tools[0].function.name])
    res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'stop'}}]}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.close();rmSync(root,{recursive:true,force:true})})
  const input=join(root,'input'),out=join(root,'out')
  const row=await searchCase({version:'amp.gaps.v1',patterns:[
    {id:'tool',tool:'find_similar',domain:'search',code:'TOOL_UNAVAILABLE',hits:[{}]}]},94000,'tool')
  writeBatch(input,'controls',gapVersion,[row])
  const baseURL='http://127.0.0.1:'+server.address().port+'/v1'
  const settings={...config,datasets:[{name:'dev',input}],clients:clients.map(c=>({...c,baseURL}))}
  const results=await matrix(settings,out)
  assert.equal(seen.length,6)
  assert.equal(seen.filter(([,tool])=>tool==='describe_tool').length,2)
  assert.equal(new Set(results.map(r=>r.dataset)).size,1)
  assert.ok(results.every(r=>r.total===1&&!r.errors&&!r.passed))
  assert.ok(!readFileSync(join(out,'matrix.json'),'utf8').includes(baseURL))
  const saved=join(root,'reports')
  settings.clients[0].keyEnv='AMP_TEST_UNAVAILABLE_KEY'
  const report=compare(settings,out,saved)
  assert.equal(report.pairs.length,9)
  assert.ok(report.pairs.every(p=>p.neither===1))
  assert.ok(!readFileSync(join(saved,'comparison.json'),'utf8').includes(baseURL))
  settings.clients[0].model='different'
  assert.throws(()=>compare(settings,out,join(root,'other')),/CONFIG_CHANGED/)
})
