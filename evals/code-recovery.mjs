// Only run the fixed generated Python template. Never execute submitted source.
import {execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'

const path='limits.py'
const read=file=>readFileSync(file,'utf8')
export function design(seed) {
  const low=1+seed%11,high=low+5+seed%7
  const expression=seed%2?'low <= value < high':'low < value <= high'
  const broken=`def accepted(value, low=${low}, high=${high}):\n    return ${expression}\n`
  const fixed=broken.replace(expression,'low <= value <= high')
  const values=[low-1,low,low+1,high-1,high,high+1]
  const expected=[false,true,true,true,true,false]
  return {broken,fixed,values,expected,low,high}
}
function probe(dir,source,values) {
  if (read(join(dir,path))!==source) throw Error('UNTRUSTED_INPUT')
  const program=source+'\nimport json\nprint(json.dumps([accepted(v) for v in '+JSON.stringify(values)+']))'
  return JSON.parse(execFileSync(process.env.PYTHON??'python3',['-I','-B','-S','-c',program],
    {cwd:dir,timeout:5000,encoding:'utf8'}))
}
export const code={
  domain:'code',profile:{read:'inspect',write:'edit'},
  prepare(dir,seed) {
    const {broken,fixed,values,expected,low,high}=design(seed)
    const task={version:'amp.workflow.v1',id:'code-'+seed,sourceDigest:digest(broken),
      instruction:`修复 limits.py 的 accepted 函数，使整数区间 [${low}, ${high}] 两端都被接受。保留原件，在副本验证边界与区间外输入。`,
      steps:[{id:'inspect',tool:'read_file',needs:[]},{id:'baseline',tool:'run_tests',needs:['inspect']},
        {id:'edit',tool:'write_patch',needs:['baseline']},{id:'test',tool:'run_tests',needs:['edit']},
        {id:'publish',tool:'publish_verified',needs:['test']}]}
    const cases={values,expected}
    const failures=seed%2?[high]:[low]
    const oracle=[
      {id:'inspect',args:{path},observation:broken},
      {id:'baseline',args:{target:'input',values},observation:failures},
      {id:'edit',args:{path},observation:digest(fixed)},
      {id:'test',args:{target:'work',values},observation:[]},
      {id:'publish',args:{path},observation:digest(fixed)}
    ]
    return folder=>{
      const input=join(folder,'input'),work=join(folder,'work'),output=join(folder,'candidate')
      mkdirSync(input)
      writeFileSync(join(input,path),broken)
      save(join(input,'tests.json'),cases)
      function tests(root,source) {
        const result=probe(root,source,values)
        return values.filter((v,i)=>result[i]!==expected[i])
      }
      return {task,expected:oracle,
        async execute(call) {
          const text=await call('inspect',{path},()=>read(join(input,path)))
          const failed=await call('baseline',{target:'input',values},()=>tests(input,broken))
          if (failed.length!==1||![low,high].includes(failed[0])) throw Error('UNEXPECTED_FAILURE')
          await call('edit',{path},()=>{
            const repaired=failed[0]===low?text.replace('low < value','low <= value'):
              text.replace('value < high','value <= high')
            mkdirSync(work)
            writeFileSync(join(work,path),repaired)
            return digest(repaired)
          })
          const remaining=await call('test',{target:'work',values},()=>tests(work,fixed))
          if (remaining.length) throw Error('REGRESSION')
          await call('publish',{path},()=>{
            const bytes=read(join(work,path))
            mkdirSync(output)
            writeFileSync(join(output,path),bytes,{flag:'wx'})
            return digest(bytes)
          })
        },
        inspect() {
          const published=existsSync(output)
          const preserved=read(join(input,path))===broken&&read(join(input,'tests.json'))===JSON.stringify(cases,null,2)+'\n'
          if (!published) return {preserved,published}
          const extra=Array.from({length:high-low+11},(_,i)=>i+low-5)
          const result=probe(output,fixed,extra)
          return {published,preserved,extraTests:extra.length,artifactDigest:digest(read(join(output,path))),
            valid:extra.every((v,i)=>result[i]===(v>=low&&v<=high))}
        }}
    }
  }
}
