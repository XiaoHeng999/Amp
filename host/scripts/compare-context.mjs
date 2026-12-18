// Offline by default. --live runs 12 paid requests on synthetic records only.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../dist/src/storage/database.js'
import { writeConversation } from '../dist/src/conversations/commands.js'
import { startAnswer, finishAnswer } from '../dist/src/conversations/stream.js'
import { completionPolicy } from '../dist/src/conversations/completion.js'
import { chatCall } from '../dist/src/conversations/chat.js'
import { compactWorkFacts } from '../dist/src/conversations/work.js'

const config={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:1}
const facts=Array.from({length:64},(_,i)=>({
  messages:[Math.floor(i/8)+1],step:i%8+1,status:'ready',approval:null,delivered:null
}))
Object.assign(facts[18],{status:'completed',approval:'completed',delivered:{path:'note.md',version:2,digest:'abc'}})
Object.assign(facts[53],{status:'waiting',approval:'pending'})
const groups=compactWorkFacts(facts)
assert.deepEqual(groups.flatMap(item=>{
  if ('step' in item) return [item]
  const {steps,...shared}=item
  return steps.map(step=>({...shared,step}))
}),facts)
const pending=facts.filter(f=>f.approval==='pending')
const delivered=facts.filter(f=>f.delivered)
assert.equal(pending.length,1)
assert.equal(delivered.length,1)
const source=pending[0].messages[0]
const readySource=delivered[0].messages[0]
const ready=facts.filter(f=>f.messages.includes(readySource) && f.status==='ready').map(f=>f.step)
const cases=[
  ['已交付成果的路径是什么？',delivered[0].delivered.path],
  ['来源消息'+source+'中，哪一步等待审批？只给阿拉伯数字。',String(pending[0].step)],
  ['来源消息'+readySource+'中，状态为ready的步骤编号有哪些？用英文逗号分隔。',ready.join(',')]
]
assert.equal(source,7)
assert.equal(cases[1][1],'6')
assert.deepEqual(ready,[1,2,4,5,6,7,8])
// Give each scenario a fresh shared prefix so a previous run cannot pre-warm just one arm.
const batch=Date.now().toString(36)
async function balance() {
  try {
    const response=await fetch('https://api.deepseek.com/user/balance',{
      headers:{Authorization:'Bearer '+process.env.DEEPSEEK_API_KEY},redirect:'error',signal:AbortSignal.timeout(10000)
    })
    if (!response.ok) return null
    const {balance_infos:info}=await response.json()
    if (info.length!==1 || !['CNY','USD'].includes(info[0].currency)) return null
    return {currency:info[0].currency,value:Number(info[0].total_balance)}
  } catch { return null }
}
async function run(db,dir,variant,id,index) {
  const [question,expected]=cases[index]
  const messages=Array.from({length:8},(_,i)=>({role:'user',content:(i===0?'批次 '+batch+'-'+index+'。':'')+'启动计划 '+(i+1)+' 的全部八个步骤。',timestamp:0}))
  const text=question+'仅返回答案，不要说明。\n已核实的任务状态（messages 为来源消息序号，从 1 开始，仅 delivered 非空表示交付）：'+JSON.stringify(variant==='full'?facts:groups)
  messages.push({role:'user',content:text,timestamp:0})
  const {conversation:c}=writeConversation(db,dir,{command:'conversation.create',version:1,requestId:'create'+id,title:'experiment'})
  const {accepted:a}=writeConversation(db,dir,{command:'turn.submit',version:1,requestId:'ask'+id,conversationId:c.id,
    branchId:c.branchId,revision:0,expectedHead:null,intent:'chat',parts:[{kind:'text',text}]})
  const active=startAnswer(db,a.turnId)
  const result=await chatCall(db,active,config,messages)
  const answer=completionPolicy(result)
  finishAnswer(db,active,answer)
  const {input,cacheRead,cacheWrite,output,cost}=result.usage
  if (answer.status!=='done' || !(input+cacheRead+cacheWrite)) throw new Error('No usable model response: '+result.stopReason)
  return {variant,index,pass:answer.text.trim()===expected,input:input+cacheRead+cacheWrite,cacheRead,cacheWrite,output,sdkUsd:cost.total}
}
async function main() {
  if (!process.argv.includes('--live')) {
    console.log('Verified lossless grouping of 64 records. Use --live for 12 paid calls.')
    return
  }
  if (!process.env.DEEPSEEK_API_KEY) throw new Error('Missing DEEPSEEK_API_KEY')
  const dir=mkdtempSync(join(tmpdir(),'amp-compare-'))
  const db=openDatabase(dir)
  try {
    const results=[]
    let before=await balance()
    for (const variant of ['full','grouped','grouped','full']) {
      const rows=[]
      for (let i=0;i<cases.length;i++) rows.push(await run(db,dir,variant,results.length+'-'+i,i))
      const after=await balance()
      const delta=before && after && before.currency===after.currency
        ? {currency:after.currency,change:+(before.value-after.value).toFixed(8)}:null
      results.push({variant,rows,delta})
      before=after
    }
    const summary=['full','grouped'].map(variant=>{
      const blocks=results.filter(r=>r.variant===variant)
      const rows=blocks.flatMap(b=>b.rows)
      const sum=key=>rows.reduce((n,r)=>n+Number(r[key]),0)
      return {variant,calls:rows.length,passed:sum('pass'),input:sum('input'),cacheRead:sum('cacheRead'),
        readShare:sum('cacheRead')/sum('input'),output:sum('output'),sdkUsd:sum('sdkUsd')}
    })
    console.log(JSON.stringify({model:config.model,batch,cases,summary,results},null,2))
  } finally { db.close();rmSync(dir,{recursive:true,force:true}) }
}
await main()
