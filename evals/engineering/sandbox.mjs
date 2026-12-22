import {mkdtempSync,writeFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {runProcess} from '../../host/dist/src/domains/process.js'

// Give only public counterexamples. Map ordered identifiers back to their source
// positions without giving model-generated text authority over the next prompt.
function counterexample(input,expected,actual) {
  const data={input,expected}
  if (Array.isArray(input) && input.every(Array.isArray) && Array.isArray(expected)
      && expected.length && expected.every(key=>typeof key==='string' && input.some(r=>r[0]===key))) {
    data.sourcePositionsInExpectedOrder=expected.map(key=>input.flatMap((r,i)=>r[0]===key?[i]:[]))
    if(Array.isArray(actual) && actual.length===expected.length && actual.every(key=>expected.includes(key)))
      data.actual=actual
  } else if(Number.isSafeInteger(actual)) data.actual=actual
  return data
}

// The judge and expected answers stay outside each disposable process.
export function gradePublic(source,tests,signal) {
  return evaluate(source,tests,signal,true)
}
export function grade(source,tests,signal) {
  return evaluate(source,tests,signal,false)
}
async function evaluate(source,tests,signal,record) {
  if(!tests.length) throw Error('EMPTY_TESTS')
  if(Buffer.byteLength(source)>32768) return {passed:false,diagnostic:'SOURCE_TOO_LARGE'}
  const dir=mkdtempSync(join(tmpdir(),'amp-grade-'))
  try {
    writeFileSync(join(dir,'candidate.py'),source)
    writeFileSync(join(dir,'main.py'),'import resource as _r; _r.setrlimit(_r.RLIMIT_NPROC,(0,0))\nimport runpy; solve=runpy.run_path("/job/candidate.py")["solve"]\n\nimport json as _j\nprint(_j.dumps([solve(x) for x in _j.load(open("/job/inputs.json"))],allow_nan=False))\n')
    writeFileSync(join(dir,'inputs.json'),JSON.stringify(tests.map(([input])=>input)))
    const py=realpathSync('/usr/bin/python3')
    const result=await runProcess('/usr/bin/prlimit',[
      '--cpu=2','--as=268435456','--fsize=0','--nofile=48','--core=0','--','/usr/bin/bwrap',
      '--unshare-all','--die-with-parent','--new-session','--cap-drop','ALL','--clearenv',
      '--ro-bind','/usr/lib','/usr/lib','--symlink','usr/lib','/lib','--ro-bind','/usr/lib64','/lib64',
      '--ro-bind',py,py,'--ro-bind',dir,'/job','--chdir','/job',py,'-ISB','/job/main.py'
    ],{env:{},timeout:4000,signal})
    if(result.stderr.startsWith('bwrap:') || result.stderr.startsWith('prlimit:')) throw Error('CHECK_UNAVAILABLE')
    if(result.status!==0) return {passed:false,diagnostic:result.error?.message ?? result.stderr.match(/^\w+(?:Error|Exception):/m)?.[0] ?? 'PYTHON_FAILURE'}
    let answers
    try { answers=JSON.parse(result.stdout) } catch { return {passed:false,diagnostic:'INVALID_OUTPUT'} }
    if(!Array.isArray(answers)||answers.length!==tests.length) return {passed:false,diagnostic:'INVALID_LENGTH'}
    const outcomes=tests.map(([,expected],i)=>isDeepStrictEqual(answers[i],expected))
    const evidence=record?{outcomes}:{}
    const failures=tests.flatMap(([input,expected],i)=>outcomes[i]?[]:[counterexample(input,expected,answers[i])])
    const matched=tests.length-failures.length
    if(!failures.length) return {passed:true,matched,...evidence}
    const examples=[]
    for(const failure of failures){
      if(JSON.stringify([...examples,failure]).length<=550) examples.push(failure)
    }
    return {passed:false,matched,...evidence,diagnostic:examples.length?JSON.stringify(examples):'OUTPUT_MISMATCH'}
  } finally {rmSync(dir,{recursive:true,force:true})}
}
