// Three-hop synthetic reference catalog. All variants have the same document count.
import {existsSync,mkdirSync,readdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
const catalog=input=>readdirSync(input).sort().map(f=>read(join(input,f)))
const hash=x=>digest(JSON.stringify(x))
export function designEvidence(seed) {
  const key=s=>digest(seed+'/'+s).slice(0,8)
  const product='P-'+key('product'),part='M-'+key('module'),series='S-'+key('series')
  const delay=20+seed%41
  const state=['resolved','conflict','insufficient'][seed%3]
  const docs=[]
  function add(label,subject,field,value,revision,active=true) {
    const id=key(label)
    docs.push({id,subject,field,value,revision,active})
    return id
  }
  const a=add('a',product,'module',part,2)
  const b=add('b',part,'series',series,3)
  const c=add('c',series,'delay_ms',delay,5,state!=='insufficient')
  const d=add('d',series,'delay_ms',delay+4,state==='conflict'?5:4,state!=='insufficient')
  add('e',product,'module','old',1)
  add('f',part,'series','retired',4,false)
  add('g',series+'0','delay_ms',999,7)
  add('h',series,'delay_ms',99,6,false)
  add('i',product+'-X','module',part,9)
  const final=state==='resolved'?[c]:state==='conflict'?[c,d].sort():[]
  const answer={state,delayMs:state==='resolved'?delay:null,citations:[a,b,...final]}
  return {docs:docs.sort((a,b)=>a.id.localeCompare(b.id)),answer,product,part,series}
}

export function latest(docs,subject,field) {
  const active=docs.filter(d=>d.active&&d.subject===subject&&d.field===field)
  const revision=Math.max(...active.map(d=>d.revision))
  return active.filter(d=>d.revision===revision).sort((a,b)=>a.id.localeCompare(b.id))
}
export function conclude(chain,records) {
  const values=new Set(records.map(d=>d.value))
  return {state:values.size===1?'resolved':values.size?'conflict':'insufficient',
    delayMs:values.size===1?records[0].value:null,citations:[...chain,...records.map(d=>d.id)]}
}

export const evidenceSearch={
  domain:'search',profile:{read:'spec',write:'publish'},
  prepare(dir,seed) {
    const {docs,answer,product,part,series}=designEvidence(seed)
    const task={version:'amp.workflow.v1',id:'evidence-'+seed,sourceDigest:hash(docs),
      instruction:`从 ${product} 依次查询模块、系列及延迟毫秒数。每跳只用有效记录中最高版本，按跳引用文档，同跳按编号排序。最高版本冲突或缺少有效记录时说明原因，不给出数值。`,
      steps:[{id:'parts',tool:'find_latest',needs:[]},{id:'series',tool:'find_latest',needs:['parts']},
        {id:'spec',tool:'find_latest',needs:['series']},{id:'publish',tool:'write_cited_answer',needs:['spec']}]}
    const expected=['parts','series','spec'].map((id,i)=>({id,
      args:{subject:[product,part,series][i],field:['module','series','delay_ms'][i]},
      observation:answer.citations.slice(i,i===2?undefined:i+1).map(k=>docs.find(d=>d.id===k))}))
    expected.push({id:'publish',args:{},observation:answer})
    return folder=>{
      const input=join(folder,'input'),out=join(folder,'answer.json')
      mkdirSync(input)
      for (const doc of docs) save(join(input,doc.id+'.json'),doc)
      return {task,expected,
        async execute(call) {
          const find=(id,subject,field)=>call(id,{subject,field},()=>latest(catalog(input),subject,field))
          const [a]=await find('parts',product,'module')
          const [b]=await find('series',a.value,'series')
          const records=await find('spec',b.value,'delay_ms')
          await call('publish',{},()=>{
            const result=conclude([a.id,b.id],records)
            save(out,result)
            return result
          })
        },
        inspect() {
          const published=existsSync(out),preserved=hash(catalog(input))===task.sourceDigest
          if (!published) return {published,preserved}
          return {published,preserved,valid:isDeepStrictEqual(read(out),answer),artifactDigest:digest(readFileSync(out))}
        }}
    }
  }
}
