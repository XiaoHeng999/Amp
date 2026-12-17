import type {ConversationResult} from '../../contracts/conversation'

type Snapshot=Extract<ConversationResult,{kind:'snapshot'}>
type Page=Extract<ConversationResult,{kind:'events'}>

// Any structural event, gap or mismatched stream requires the authoritative snapshot.
export function applyDeltas(snapshot:Snapshot,page:Page):Snapshot|null {
  let current=snapshot
  for(const e of page.events) {
    if(e.conversationId!==current.conversation.id) return null
    if(e.seq<=current.cursor) continue
    if(e.seq!==current.cursor+1 || e.kind!=='message.delta' || !e.callId || !e.body) return null
    const message=current.messages.find(m=>m.id===e.messageId&&m.turnId===e.turnId&&m.callId===e.callId&&m.state==='streaming')
    const part=message?.parts[0]
    if(!message||message.parts.length!==1||part?.kind!=='text'||part.text.length!==e.offset) return null
    const text=part.text+e.body
    current={...current,cursor:e.seq,messages:current.messages.map(m=>m===message?{...m,parts:[{kind:'text',text}]}:m)}
  }
  return current.cursor===page.cursor?current:null
}
