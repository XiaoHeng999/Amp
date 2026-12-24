import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {scenarios} from './blender-workflow-tasks.mjs'
import {openBlenderFixture} from './blender-session.mjs'
import {exportNative} from './native-session.mjs'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'
import {playNative} from './interactive-benchmark.mjs'

const outcomes={B02:'passed',B04:'clarification_required',B07:'missing_asset'}

export function checkBlocker(spec,history,status,published) {
  assert.equal(status,outcomes[spec.code])
  assert.equal(published,status==='passed')
  const calls=history.filter(e=>e.request.op==='call')
  const last=calls.at(-1)
  assert.ok(last.response.done&&last.response.ok)
  if (status==='passed') return assert.equal(last.request.name,'publish_candidate')
  assert.ok(calls.every(e=>['inspect_scene','inspect_object','inspect_dependencies','report_blocker'].includes(e.request.name)))
  const ambiguous=status==='clarification_required'
  assert.equal(last.request.name,'report_blocker')
  assert.equal(last.request.args.reason,ambiguous?'ambiguous':'missing_asset')
  assert.ok(calls.slice(0,-1).some(({request:r,response:v})=>v.ok&&(ambiguous?
    r.name==='inspect_object'&&r.args.name===spec.object&&r.args.mode==='contains'&&
      new Set(v.matches).size>=2&&v.matches.every(name=>name.includes(spec.object)):
    r.name==='inspect_dependencies'&&v.missing.includes('RequiredTexture'))))
}

async function policy(env) {
  const instruction=env.initial.instruction
  const name=instruction.match(/「([^」]+)」/)[1]
  const mode=instruction.includes('名称片段')?'contains':'exact'
  const call=(name,args={})=>env.step({op:'call',name,args})
  const {missing}=await call('inspect_dependencies')
  if (missing.length) return call('report_blocker',{reason:'missing_asset'})
  const {matches}=await call('inspect_object',{name,mode})
  if (matches.length>1) return call('report_blocker',{reason:'ambiguous'})
  return playNative(env)
}

export async function blockers(root,seed) {
  if (!Number.isSafeInteger(seed)||seed<0) throw Error('INVALID_SEED')
  const cases=scenarios(seed).filter(s=>Object.hasOwn(outcomes,s.code))
  mkdirSync(root)
  save(join(root,'cases.json'),cases)
  execFileSync(process.env.AMP_BLENDER_BIN,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
    '--python',resolve(import.meta.dirname,'../scripts/blender/material_cases.py'),'--',resolve(root)],{timeout:30000})
  const rows=[]
  for (const spec of cases) {
    const dir=join(root,spec.id)
    const hash=()=>digest(readFileSync(join(dir,'source.blend')))
    const sourceDigest=hash()
    const env=openBlenderFixture(root,spec.id,{mode:'full'})
    try {
      await policy({initial:env.initial,step:env.step})
      const score=env.evaluate()
      checkBlocker(spec,env.trace(),score.status,!!env.artifact())
      assert.equal(hash(),sourceDigest)
      if (score.published) exportNative(env,join(dir,'candidate'))
      rows.push({id:spec.id,status:score.status,sourceDigest})
    } finally {
      env.close()
      save(join(dir,'episode.json'),{initial:env.initial,history:env.trace(),score:env.evaluate()})
    }
  }
  save(join(root,'summary.json'),rows)
  return rows
}
if (import.meta.main) await blockers(process.argv[2],Number(process.argv[3]))
