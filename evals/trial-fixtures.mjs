import {createAssistantMessageEventStream} from '../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import {createCodingChangeSet} from '../host/dist/src/domains/coding/coding-change-sets.js'

export function scripted(selected,index,name,args) {
  const stream=createAssistantMessageEventStream()
  const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}
  const message={role:'assistant',api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:'toolUse',
    timestamp:Date.now(),content:[{type:'toolCall',id:'call_'+index,name,arguments:args}]}
  stream.push({type:'start',partial:{...message,content:[]}})
  stream.push({type:'done',message,reason:'toolUse'})
  return stream
}
export function seed(db,dir,runId) {
  const set=createCodingChangeSet(db,dir,runId,[{target:'source.txt',proposed:Buffer.from('private-diff')}])
  return (id,failures,code,time)=>db.prepare(`INSERT INTO coding_test_runs
    (id,change_set_id,command,args_json,exit_code,stdout,stderr,failures_json,created_at)
    VALUES (?,?,'private-command','[]',?,'private-out','private-err',?,?)`).run(id,set.id,code,JSON.stringify(failures),time)
}
