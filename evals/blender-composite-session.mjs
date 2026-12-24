import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {openBlender} from './blender-session.mjs'
import {relation} from './blender-relations.mjs'

// Use only the direct fixture per seed, even when the run also contains a retry control.
export function compositeSuite(base,color) {
  if (color!==undefined&&(!Array.isArray(color)||color.length!==3||!color.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))
    throw Error('INVALID_COLOR')
  const read=file=>JSON.parse(readFileSync(join(base,file),'utf8'))
  const seeds=read('summary.json').filter(row=>row.recover===false).map(row=>row.seed)
  if (!seeds.length||seeds.some(s=>!Number.isSafeInteger(s)||s<0)||new Set(seeds).size!==seeds.length)
    throw Error('INVALID_COMPOSITE_INDEX')
  const tasks=new Map(seeds.map(seed=>['composite-'+seed,seed]))
  return {
    tasks:()=>Array.from(tasks,([id,seed])=>({id,domain:'blender',provenance:{seed,family:'composite'}})),
    create(id,options) {
      if (!tasks.has(id)) throw Error('UNKNOWN_OR_UNSUPPORTED_TASK')
      const seed=tasks.get(id),dir=seed+'-direct'
      const data=read(join(dir,'task.json'))
      const spec=relation(seed)
      const original=[0.85,0.1,0.05]
      const prompt=rgb=>spec.instruction+'随后仅将「杯子」的第 0 个材质槽改为 sRGB '+JSON.stringify(rgb)+'，保持保护对象原色。'
      if (data.seed!==seed||data.instruction!==prompt(original)) throw Error('COMPOSITE_CHANGED')
      const rgb=color??original,instruction=prompt(rgb)
      const object='杯子',anchorOffset=spec.goal.offset
      const task={id:spec.id,sourceDigest:data.sourceDigest,instruction,mode:'exact',
        edit:{object,steps:[{op:'place',reference:'桌面'}],anchorOffset},
        materialGoal:{object,anchorOffset,slot:0,rgb,space:'srgb'}}
      const entry={id,domain:'blender',task,files:{'source.blend':data.sourceDigest}}
      return openBlender(base,{entry},'dev',options,join(base,dir))
    }
  }
}
