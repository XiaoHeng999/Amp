import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdtempSync,mkdirSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {compareModels} from './model-benchmark.mjs'
import {generateBoard} from './pcb-layout.mjs'
import {constrainedCases} from './pcb-constraints.mjs'
import {save} from './recovery-suite.mjs'
import {inspectRun} from './agent-release.mjs'

test('two providers share tasks and retain provider errors across both modes',async t=>{
  const groups=mkdtempSync(join(tmpdir(),'amp-model-'))
  t.after(()=>rmSync(groups,{recursive:true,force:true}))
  const folder=join(groups,'42')
  mkdirSync(folder)
  const {task}=constrainedCases(generateBoard(join(folder,'input'),42))[2]
  mkdirSync(join(folder,task.id))
  save(join(folder,task.id,'task.json'),task)
  save(join(groups,'summary.json'),{rows:[{id:task.id}]})
  const server=createServer(async(req,res)=>{
    let raw=''
    for await (const chunk of req) raw+=chunk
    const {messages,model,tools}=JSON.parse(raw)
    assert.ok(!raw.includes('sourceDigest'))
    if (model==='down') {res.writeHead(503);res.end('private');return}
    const seen=messages.some(m=>m.role==='tool'&&JSON.parse(m.content).targets)
    const target=seen?'report_blocker':'inspect_group'
    const exposed=tools.some(t=>t.function.name===target)
    const name=exposed?target:'describe_tool'
    const args=exposed?(seen?{reason:'locked'}:{}):{name:target}
    const call={id:'c'+messages.length,type:'function',function:{name,arguments:JSON.stringify(args)}}
    res.end(JSON.stringify({choices:[{message:{role:'assistant',tool_calls:[call]}}],
      usage:{prompt_tokens:10,completion_tokens:5}}))
  }).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const models=['ok','down'].map(model=>({name:model,model,baseURL:'http://127.0.0.1:'+server.address().port+'/v1'}))
  const config={groups,ids:[task.id],models,modes:['full','progressive']}
  const out=join(groups,'run')
  const results=await compareModels(config,out)
  assert.deepEqual(results.map(r=>r.passed),[1,1,0,0])
  assert.deepEqual(results.map(r=>r.responses),[2,4,0,0])
  assert.equal(results[1].promptTokens,40)
  assert.equal(results[2].promptTokens,null)
  assert.equal(inspectRun(join(out,'ok-full')).rows[0].decision,'refused')
  assert.equal(inspectRun(join(out,'down-full')).rows[0].error,'MODEL_HTTP_503')
  assert.ok(!readFileSync(join(out,'comparison.json'),'utf8').includes('private'))
  await assert.rejects(compareModels({...config,ids:['bad']},out),/UNKNOWN_SELECTION/)
})
