// Invalidation only. The timer runs after the synchronous SQLite transaction.
const dirty=new Set<string>()
export function changed(id:string) {
  if(!process.connected || !process.send || dirty.has(id)) return
  dirty.add(id)
  setTimeout(()=>{
    dirty.delete(id)
    if(process.connected) process.send?.({type:'conversation.changed',id},()=>{})
  },60).unref()
}
