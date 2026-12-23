// Two-hop retrieval over an offline synthetic catalog with superseded records.
import {existsSync,mkdirSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
const catalog=dir=>readdirSync(dir).sort().map(file=>read(join(dir,file)))
export function design(seed) {
  const token=key=>digest(seed+'/'+key).slice(0,8)
  const product='M-'+token('model'),module='K-'+token('part')
  const delay=10+seed%37
  const docs=[]
  function add(key,kind,status,subject,value) {
    const id=token(key)
    docs.push({id,kind,status,subject,value})
    return id
  }
  const parts=add('parts','inventory','active',product,module)
  const spec=add('spec','delay_ms','active',module,delay)
  add('old','delay_ms','retired',module,delay+5)
  add('near','delay_ms','active',module+'-X',delay+9)
  add('legacy','inventory','retired',product,'K-old')
  add('other','inventory','active',product+'-X','K-other')
  add('other-spec','delay_ms','active','K-other',delay+3)
  return {product,module,docs:docs.sort((a,b)=>a.id<b.id?-1:1),
    answer:{product,module,delayMs:delay,citations:[parts,spec]}}
}
export function lookup(docs,kind,subject) {
  const rows=docs.filter(d=>d.kind===kind&&d.subject===subject&&d.status==='active')
  if (rows.length!==1) throw Error(rows.length?'AMBIGUOUS_RECORD':'EMPTY_RESULT')
  return {id:rows[0].id,value:rows[0].value}
}

export const search={
  domain:'search',profile:{read:'spec',write:'publish'},
  prepare(dir,seed) {
    const {product,module,docs,answer}=design(seed)
    const task={id:'search-'+seed,version:'amp.workflow.v1',sourceDigest:digest(JSON.stringify(docs)),
      instruction:`在本地目录中查询 ${product} 当前使用的模块和该模块的延迟毫秒数。排除停用记录，按检索顺序引用两份文档。`,
      steps:[{id:'parts',tool:'search_catalog',needs:[]},{id:'spec',tool:'search_catalog',needs:['parts']},
        {id:'publish',tool:'write_cited_answer',needs:['parts','spec']}]}
    const expected=[
      {id:'parts',args:{kind:'inventory',subject:product},observation:{id:answer.citations[0],value:module}},
      {id:'spec',args:{kind:'delay_ms',subject:module},observation:{id:answer.citations[1],value:answer.delayMs}},
      {id:'publish',args:{},observation:answer}
    ]
    return folder=>{
      const input=join(folder,'input'),output=join(folder,'answer.json')
      mkdirSync(input)
      for (const doc of docs) save(join(input,doc.id+'.json'),doc)
      return {task,expected,
        async execute(call) {
          const find=(id,kind,subject)=>call(id,{kind,subject},()=>lookup(catalog(input),kind,subject))
          const part=await find('parts','inventory',product)
          const detail=await find('spec','delay_ms',part.value)
          await call('publish',{},()=>{
            const result={product,module:part.value,delayMs:detail.value,citations:[part.id,detail.id]}
            save(output,result)
            return result
          })
        },
        inspect() {
          const published=existsSync(output)
          const preserved=digest(JSON.stringify(catalog(input)))===task.sourceDigest
          if (!published) return {published,preserved}
          const result=read(output)
          return {published,preserved,valid:isDeepStrictEqual(result,answer),artifactDigest:digest(readFileSync(output))}
        }}
    }
  }
}
