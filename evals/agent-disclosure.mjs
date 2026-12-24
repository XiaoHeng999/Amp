import {catalog,validateCall} from './agent-tools.mjs'

// Catalog exposure never grants execution. Only the session's bound tools can run.
const nearby={
  pcb:[['inspect_net_class','查看网络类规则。','network'],['inspect_symbol','按位号查找原理图符号。','reference']],
  blender:[['inspect_collection','按名称查询集合。','name'],['inspect_image','按名称查询图片。','name']],
  code:[['read_revision','读取指定提交的文件清单。','revision'],['inspect_package','查看依赖包元数据。','name']],
  search:[['find_archived','查询主体的历史版本。','subject'],['find_similar','按前缀检索相近编号。','subject']]
}
nearby.blender_live=nearby.blender
nearby.pcb_live=nearby.pcb
nearby.pcb_group=nearby.pcb
nearby.code_live=nearby.code
nearby.search_live=nearby.search
export function session(domain,{mode='progressive',distractors=false,allowed,limit=32}={}) {
  if (!['full','progressive'].includes(mode)||!Number.isSafeInteger(limit)||limit<1) throw Error('INVALID_SESSION')
  const tools=catalog(domain)
  const permitted=new Set(allowed??tools.map(t=>t.name))
  if ([...permitted].some(name=>!tools.some(t=>t.name===name))) throw Error('UNKNOWN_TOOL')
  if (distractors) for (const [name,description,key] of nearby[domain]) {
    tools.push({name,description,inputSchema:{type:'object',properties:{[key]:{type:'string',minLength:1}},
      required:[key],additionalProperties:false}})
  }
  tools.sort((a,b)=>a.name.localeCompare(b.name))
  const index=new Map(tools.map(t=>[t.name,t]))
  const initial=mode==='full'?tools:tools.map(({name,description})=>({name,description}))
  const shown=new Set(mode==='full'?index.keys():[])
  const bytes=x=>Buffer.byteLength(JSON.stringify(x))
  const metrics={initialBytes:bytes(initial),schemaBytes:0,disclosures:0,attempts:0,rejected:0}
  return {
    list:()=>structuredClone(initial),
    describe(name) {
      const tool=index.get(name)
      if (!tool) return {ok:false,code:'UNKNOWN_TOOL'}
      if (!shown.has(name)) {
        shown.add(name)
        metrics.disclosures++
        metrics.schemaBytes+=bytes({op:'describe',name})+bytes({ok:true,inputSchema:tool.inputSchema})
      }
      return {ok:true,inputSchema:structuredClone(tool.inputSchema)}
    },
    check(name,args) {
      metrics.attempts++
      let result
      if (metrics.attempts>limit) result={ok:false,code:'BUDGET_EXHAUSTED'}
      else if (!index.has(name)) result={ok:false,code:'UNKNOWN_TOOL'}
      else if (!shown.has(name)) result={ok:false,code:'SCHEMA_REQUIRED'}
      else if (!permitted.has(name)) result={ok:false,code:'TOOL_UNAVAILABLE'}
      else result=validateCall(domain,name,args)
      if (!result.ok) metrics.rejected++
      return result
    },
    metrics:()=>({...metrics,totalBytes:metrics.initialBytes+metrics.schemaBytes})
  }
}
