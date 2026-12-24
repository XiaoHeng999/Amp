// Interpret a tiny patch vocabulary and rebuild canonical trusted source before spawning Python.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {isDeepStrictEqual} from 'node:util'

export function canonicalProject(files,design) {
  const config=/^FACTOR = (\d{1,6})\nOFFSET = (\d{1,6})\nCAP = (\d{1,6})\n$/.exec(files['config.py'])
  const op=/return n \* FACTOR ([+-]) OFFSET/.exec(files['convert.py'])
  const comparison=/return value, value (<=|<|==|>=|>|!=) CAP/.exec(files['policy.py'])
  if (!config||!op||!comparison) throw Error('UNSUPPORTED_PATCH')
  const [factor,offset,cap]=config.slice(1).map(Number)
  const template=design.fixed
  const project={
    'config.py':`FACTOR = ${factor}\nOFFSET = ${offset}\nCAP = ${cap}\n`,
    'convert.py':template['convert.py'].replace(' + OFFSET',' '+op[1]+' OFFSET'),
    'policy.py':template['policy.py'].replace('<= CAP',comparison[1]+' CAP'),
    'tests.json':template['tests.json']
  }
  if (!isDeepStrictEqual(files,project)) throw Error('UNSUPPORTED_PATCH')
  return project
}

export function testProject(files,design,values) {
  if (!Array.isArray(values)||!values.length||values.length>128||
      !values.every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=1000000)) throw Error('INVALID_TESTS')
  const project=canonicalProject(files,design)
  const dir=mkdtempSync(join(tmpdir(),'amp-code-live-'))
  try {
    for (const [file,text] of Object.entries(project)) writeFileSync(join(dir,file),text,{flag:'wx'})
    const program='import json,sys\nsys.path.append(".")\nfrom policy import check\n'+
      'print(json.dumps([check(v) for v in json.load(sys.stdin)]))'
    const result=JSON.parse(execFileSync(process.env.PYTHON??'python3',['-I','-S','-B','-c',program],
      {input:JSON.stringify(values),cwd:dir,timeout:5000,encoding:'utf8'}))
    return values.map((input,i)=>{
      const value=input*design.factor+design.offset
      const expected=[value,value<=design.cap]
      return {input,expected,actual:result[i],passed:isDeepStrictEqual(expected,result[i])}
    })
  } finally {rmSync(dir,{recursive:true,force:true})}
}
