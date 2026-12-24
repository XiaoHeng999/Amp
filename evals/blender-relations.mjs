import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'
import {openBlender} from './blender-session.mjs'
import {exportNative} from './native-session.mjs'

export function relation(seed) {
  if (!Number.isSafeInteger(seed)||seed<0) throw Error('INVALID_SEED')
  const anchor=[-0.12,0.04*(seed%3-1)]
  const offset=[0.18,seed%2?0.08:-0.08]
  const layout={anchor,angle:(seed%5-2)*Math.PI/6,center:[0.02,-0.03,0]}
  return {id:'B06-'+seed,layout,goal:{frame:'reference',offset},
    instruction:`移动杯子，使其包围盒中心在桌面局部 XY 轴上相对定位块偏移 ${JSON.stringify(offset)} 米。杯底接触桌面，保持父级、材质与其他对象不变。`}
}

export function solve(goal,info) {
  return [...info.anchor.map((x,i)=>x+goal.offset[i]),0]
}

export async function runRelation(dir,spec) {
  mkdirSync(dir)
  save(join(dir,'layout.json'),spec.layout)
  execFileSync(process.env.AMP_BLENDER_BIN,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
    '--python',resolve(import.meta.dirname,'../scripts/blender/spatial_scene.py'),'--',resolve(dir)],{timeout:30000})
  const sourceDigest=digest(readFileSync(join(dir,'source.blend')))
  const {id,goal,instruction}=spec
  const edit={object:'杯子',steps:[{op:'place',reference:'桌面'}],anchorOffset:goal.offset}
  const task={id,instruction,sourceDigest,mode:'exact',edit}
  save(join(dir,'task.json'),{id,instruction,sourceDigest,goal})
  const entry={id,domain:'blender',task,files:{'source.blend':sourceDigest}}
  const env=openBlender(dir,{entry},'dev',{mode:'full'},dir)
  async function call(name,args={}) {
    const result=await env.step({op:'call',name,args})
    if (!result.ok) throw Error(name+' '+result.code)
    return result
  }
  try {
    await call('inspect_scene')
    await call('inspect_dependencies')
    const info=await call('inspect_object',{name:'杯子',mode:'exact'})
    const meters=solve(goal,info)
    const {revision}=await call('plan_spatial_edit',{object:'杯子',frame:goal.frame,meters})
    for (const name of ['simulate_approval','execute_plan','verify_candidate','publish_candidate'])
      await call(name,{revision})
    exportNative(env,join(dir,'candidate'))
    return {id,meters,status:env.evaluate().status}
  } finally {
    env.close()
    save(join(dir,'episode.json'),{initial:env.initial,history:env.trace(),score:env.evaluate()})
  }
}

if (import.meta.main) {
  const [root,start,n]=process.argv.slice(2)
  if (!Number.isSafeInteger(Number(n))||Number(n)<1) throw Error('Usage: blender-relations.mjs NEW_DIR FIRST COUNT')
  mkdirSync(root)
  const rows=[]
  for (let i=0;i<Number(n);i++) {
    const spec=relation(Number(start)+i)
    rows.push(await runRelation(join(root,spec.id),spec))
  }
  save(join(root,'summary.json'),rows)
}
