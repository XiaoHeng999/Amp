import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { writeConversation } from '../host/dist/src/conversations/commands.js'
import { parseConversationRequest } from '../host/dist/src/conversations/protocol.js'
import { getConversation } from '../host/dist/src/conversations/store.js'
import { workItems } from '../host/dist/src/conversations/work.js'
import { startRun } from '../host/dist/src/tasks/resume-service.js'
export async function workspaceTrial(run) {
  const dir = mkdtempSync(join(tmpdir(),'amp-directories-'))
  const db = openDatabase(dir)
  try {
    for (const folder of ['src/sub','src-private','outside']) mkdirSync(join(dir,folder),{recursive:true})
    const send = fields => writeConversation(db,dir,parseConversationRequest({version:1,...fields}))
    const {conversation:c} = send({command:'conversation.create',requestId:'create',title:'read-only'})
    function submit(fields) {
      const {headMessageId,revision} = getConversation(db,dir,c.id)
      return send({command:'turn.submit',conversationId:c.id,branchId:c.branchId,requestId:'r'+revision,
        expectedHead:headMessageId,revision,parts:[{kind:'text',text:'plan'}],...fields}).accepted.turnId
    }
    function launch(steps,sources) {
      const planId = submit({intent:'plan',steps,sources})
      submit({intent:'execute',launch:{planId,positions:steps.map((_,i)=>i+1)}})
      return workItems(db,dir,c.id).filter(item=>item.planId===planId).sort((a,b)=>a.position-b.position).map(({taskId})=>startRun(db,dir,taskId,'model'))
    }
    await run({dir,db,launch,submit})
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
}
