// Offline benchmark. The temporary profile contains synthetic messages only.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../dist/src/storage/database.js'
import { writeConversation } from '../dist/src/conversations/commands.js'
import { getConversation } from '../dist/src/conversations/store.js'
import { startAnswer, finishAnswer } from '../dist/src/conversations/stream.js'
import { chatHistory } from '../dist/src/conversations/context.js'

const config={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:2}
function benchmark(rounds,plans) {
  const workspace=mkdtempSync(join(tmpdir(),'amp-context-'))
  const db=openDatabase(workspace)
  try {
    const {conversation}=writeConversation(db,workspace,{version:1,command:'conversation.create',requestId:'create',title:'bench'})
    let serial=0
    function submit(intent,extra={}) {
      const c=getConversation(db,workspace,conversation.id)
      const result=writeConversation(db,workspace,{version:1,command:'turn.submit',requestId:String(++serial),
        conversationId:c.id,branchId:c.branchId,expectedHead:c.headMessageId,revision:c.revision,
        intent,parts:[{kind:'text',text:'消息 '+serial}],...extra})
      return result.accepted.turnId
    }
    for(let i=0;i<rounds;i++) {
      if(plans) {
        const steps=[1,2,3].map(n=>({goal:'步骤 '+n,target:i+'-'+n+'.md',after:0}))
        const planId=submit('plan',{steps})
        submit('execute',{launch:{planId,positions:[1,2,3]}})
      } else {
        finishAnswer(db,startAnswer(db,submit('chat')),{status:'done',outcome:'answered',text:'回复 '+i})
      }
    }
    const active=startAnswer(db,submit('chat'))
    const read=()=>chatHistory(db,workspace,active,config)
    const prepare=db.prepare.bind(db)
    let statements=0
    db.prepare=(...args)=>{statements++;return prepare(...args)}
    const messages=read()
    db.prepare=prepare
    assert.ok(statements<=(plans?2:1),'Unexpected per-message or per-task SQL preparation')
    assert.equal(messages.length,rounds*2+1)
    if(plans) assert.equal(messages.at(-1).content.match(/"steps":\[1,2,3\]/g)?.length,rounds)
    const payload=JSON.stringify(messages.map(({role,content})=>[role,content]))
    if(plans) assert.ok(Buffer.byteLength(payload)<27983,'Expected smaller payload than the ungrouped fixture')
    const digest=createHash('sha256').update(payload).digest('hex').slice(0,16)
    for(let i=0;i<3;i++) read()
    const times=Array.from({length:21},()=>{
      const start=performance.now()
      read()
      return performance.now()-start
    }).sort((a,b)=>a-b)
    console.log(JSON.stringify({rounds,plans,statements,bytes:Buffer.byteLength(payload),digest,medianMs:+times[10].toFixed(3)}))
  } finally {
    db.close()
    rmSync(workspace,{recursive:true,force:true})
  }
}
benchmark(5,false)
benchmark(200,false)
benchmark(50,true)
