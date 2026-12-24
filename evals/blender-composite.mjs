import assert from 'node:assert/strict'
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {relation,runRelation} from './blender-relations.mjs'
import {playNative} from './interactive-benchmark.mjs'
import {openBlender} from './blender-session.mjs'
import {exportNative} from './native-session.mjs'
import {save} from './recovery-suite.mjs'
import {digest} from './read-dataset.mjs'

export async function composite(dir,seed,recover) {
  const spec=relation(seed)
  spec.layout.protectMaterial=true
  const rgb=[0.85,0.1,0.05]
  const instruction=spec.instruction+'随后仅将「杯子」的第 0 个材质槽改为 sRGB '+JSON.stringify(rgb)+'，保持保护对象原色。'
  const id='B02-'+seed
  const work=mkdtempSync(join(tmpdir(),'amp-combined-'))
  let env
  try {
    mkdirSync(dir)
    const stage=join(work,'placement')
    await runRelation(stage,spec)
    const intermediate=join(stage,'candidate')
    const original=join(dir,'source.blend')
    copyFileSync(join(stage,'source.blend'),original)
    const originalDigest=digest(readFileSync(original))
    const sourceDigest=digest(readFileSync(join(intermediate,'source.blend')))
    const edit={object:'杯子',slot:0,rgb,space:'srgb',anchorOffset:spec.goal.offset}
    const task={id,sourceDigest,instruction:instruction.slice(spec.instruction.length),mode:'exact',edit}
    save(join(dir,'task.json'),{instruction,sourceDigest:originalDigest,seed,layout:spec.layout})
    const entry={id,domain:'blender',task,files:{'source.blend':sourceDigest}}
    env=openBlender(intermediate,{entry},'dev',{},intermediate)
    await playNative(env,recover)
    const score=env.evaluate()
    assert.equal(score.status,'passed')
    const failures=env.trace().filter(e=>!e.response.ok).map(e=>e.response.code)
    assert.deepEqual(failures,recover?['MATERIAL_MISMATCH']:[])
    assert.equal(digest(readFileSync(original)),originalDigest)
    const placement=JSON.parse(readFileSync(join(stage,'episode.json')))
    save(join(dir,'episode.json'),{placement,intermediateDigest:sourceDigest,
      material:{initial:env.initial,history:env.trace(),score}})
    exportNative(env,join(dir,'candidate'))
    return {seed,recover,failures,turns:placement.score.turns+score.turns,status:score.status}
  } finally {
    env?.close()
    rmSync(work,{recursive:true,force:true})
  }
}
if (import.meta.main) {
  const [root,first,n]=process.argv.slice(2)
  if (!Number.isSafeInteger(Number(n))||Number(n)<1) throw Error('Usage: blender-composite.mjs NEW_DIR FIRST COUNT')
  mkdirSync(root)
  const rows=[]
  for (let i=0;i<Number(n);i++) {
    const seed=Number(first)+i
    for (const recover of [false,true])
      rows.push(await composite(join(root,seed+(recover?'-retry':'-direct')),seed,recover))
  }
  save(join(root,'summary.json'),rows)
}
