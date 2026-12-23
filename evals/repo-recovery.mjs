// Small trusted Python projects. The runner never imports files from a submitted repository.
import {execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'

export const projectFiles=['config.py','convert.py','policy.py','tests.json']
const fingerprint=files=>digest(JSON.stringify(files))
const load=dir=>Object.fromEntries(projectFiles.map(f=>[f,readFileSync(join(dir,f),'utf8')]))
function write(dir,files) {
  mkdirSync(dir)
  for (const [name,text] of Object.entries(files)) writeFileSync(join(dir,name),text,{flag:'wx'})
}
export function designRepo(seed) {
  const factor=2+seed%5,offset=1+seed%7,limit=5+seed%13
  const cap=limit*factor+offset
  const values=[0,limit-1,limit,limit+1]
  const expected=values.map(n=>[factor*n+offset,n<=limit])
  const fixed={
    'config.py':`FACTOR = ${factor}\nOFFSET = ${offset}\nCAP = ${cap}\n`,
    'convert.py':'from config import FACTOR, OFFSET\n\ndef convert(n):\n    return n * FACTOR + OFFSET\n',
    'policy.py':'from config import CAP\nfrom convert import convert\n\ndef check(n):\n    value = convert(n)\n    return value, value <= CAP\n',
    'tests.json':JSON.stringify({values,expected})+'\n'
  }
  const bugs=[['policy.py','<= CAP','< CAP'],['convert.py','+ OFFSET','- OFFSET'],
    ['config.py','FACTOR = '+factor,'FACTOR = '+(factor+1)]]
  const [file,good,bad]=bugs[seed%3]
  const broken={...fixed,[file]:fixed[file].replace(good,bad)}
  const failures=values.filter(n=>seed%3===0?n===limit:seed%3===1||n!==0)
  return {broken,fixed,file,values,failures,factor,offset,cap}
}

function probe(files,values,design) {
  const {broken,fixed,factor,offset,cap}=design
  if (![broken,fixed].some(template=>fingerprint(template)===fingerprint(files))) throw Error('UNTRUSTED_REPO')
  const tmp=mkdtempSync(join(tmpdir(),'amp-generated-'))
  try {
    write(join(tmp,'src'),files)
    const program='import json,sys\nsys.path.append("src")\nfrom policy import check\n'+
      'print(json.dumps([check(n) for n in '+JSON.stringify(values)+']))'
    const result=JSON.parse(execFileSync(process.env.PYTHON??'python3',['-I','-S','-B','-c',program],
      {cwd:tmp,timeout:5000,encoding:'utf8'}))
    return values.filter((n,i)=>{
      const value=n*factor+offset
      return result[i][0]!==value||result[i][1]!==(value<=cap)
    })
  } finally {rmSync(tmp,{recursive:true,force:true})}
}

export function repoEvidence(folder,seed) {
  const d=designRepo(seed)
  const input=load(join(folder,'input')),output=join(folder,'candidate')
  const preserved=fingerprint(input)===fingerprint(d.broken),published=existsSync(output)
  if (!published) return {published,preserved}
  const fixed=load(output)
  return {published,preserved,artifactDigest:fingerprint(fixed),valid:fingerprint(fixed)===fingerprint(d.fixed)}
}
export const repo={
  domain:'code',profile:{read:'inspect',write:'edit'},
  prepare(dir,seed) {
    const d=designRepo(seed)
    const {factor,offset,cap,broken,fixed,values,failures,file}=d
    const task={version:'amp.workflow.v1',id:'repo-'+seed,sourceDigest:fingerprint(broken),
      instruction:`修复 policy.check(n) 的跨模块计算。返回值为 n × ${factor} + ${offset} 以及该值是否不超过 ${cap}。保留接口和测试，只在副本修改一个源文件。`,
      steps:[{id:'inspect',tool:'read_project',needs:[]},{id:'baseline',tool:'run_tests',needs:['inspect']},
        {id:'edit',tool:'patch_module',needs:['baseline']},{id:'test',tool:'run_tests',needs:['edit']},
        {id:'publish',tool:'publish_project',needs:['test']}]}
    const expected=[
      {id:'inspect',args:{files:projectFiles},observation:broken},
      {id:'baseline',args:{values},observation:failures},
      {id:'edit',args:{file},observation:digest(fixed[file])},
      {id:'test',args:{values},observation:[]},
      {id:'publish',args:{},observation:fingerprint(fixed)}
    ]
    return folder=>{
      const src=join(folder,'input'),work=join(folder,'work'),out=join(folder,'candidate')
      write(src,broken)
      const extra=Array.from({length:31},(_,i)=>i-4).filter(n=>!values.includes(n))
      return {task,expected,
        async execute(call) {
          const files=await call('inspect',{files:projectFiles},()=>load(src))
          const errors=await call('baseline',{values},()=>probe(files,values,d))
          if (!errors.length) throw Error('MISSING_DEFECT')
          const target=errors.length===1?'policy.py':errors.includes(0)?'convert.py':'config.py'
          await call('edit',{file:target},()=>{
            const text=files[target].replace('value < CAP','value <= CAP').replace('- OFFSET','+ OFFSET')
              .replace(/^FACTOR = \d+/m,'FACTOR = '+factor)
            write(work,{...files,[target]:text})
            return digest(text)
          })
          const result=await call('test',{values},()=>probe(load(work),values,d))
          if (result.length||probe(load(work),extra,d).length) throw Error('REGRESSION')
          await call('publish',{},()=>{
            write(out,load(work))
            return fingerprint(load(out))
          })
        },
        inspect:()=>repoEvidence(folder,seed)}
    }
  }
}
