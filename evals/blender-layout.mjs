import {execFileSync} from 'node:child_process'
import {mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {scenarios} from './blender-workflow-tasks.mjs'
import {openBlenderFixture} from './blender-session.mjs'
import {exportNative} from './native-session.mjs'
import {playNative} from './interactive-benchmark.mjs'
import {save} from './recovery-suite.mjs'

export function scene(seed,mode='basic') {
  if (!Number.isSafeInteger(seed)||seed<0) throw Error('INVALID_SEED')
  const index=seed%3
  if (!['basic','shared'].includes(mode)) throw Error('UNKNOWN_LAYOUT_MODE')
  const spec=scenarios(seed)[mode==='shared'?2:1]
  return {...spec,...(mode==='shared'?{sharedUsers:index+1}:{}),layout:{shape:['box','column','sphere'][index],
    neighbors:index,parent:index===2,center:[0,index,Math.floor(seed/3)%3]}}
}

export async function generateScenes(root,first,count,mode='basic') {
  if (!Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(first+count-1)) throw Error('INVALID_COUNT')
  const cases=Array.from({length:count},(_,i)=>scene(first+i,mode))
  mkdirSync(root)
  save(join(root,'cases.json'),cases)
  execFileSync(process.env.AMP_BLENDER_BIN,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
    '--python',resolve(import.meta.dirname,'../scripts/blender/material_cases.py'),'--',resolve(root)],
    {timeout:30000+count*5000,stdio:['ignore','ignore','pipe']})
  const rows=[]
  for (const {id,layout} of cases) {
    const env=openBlenderFixture(root,id)
    try {
      await playNative(env)
      const score=env.evaluate()
      if (score.status!=='passed') throw Error('SCENE_FAILED_'+id)
      const dir=join(root,id)
      exportNative(env,join(dir,'candidate'))
      save(join(dir,'episode.json'),{initial:env.initial,history:env.trace(),score})
      rows.push({id,layout,turns:score.turns})
    } finally {env.close()}
  }
  save(join(root,'summary.json'),rows)
  return rows
}

if (import.meta.main) {
  const [root,first,count,mode]=process.argv.slice(2)
  await generateScenes(root,Number(first),Number(count),mode)
}
