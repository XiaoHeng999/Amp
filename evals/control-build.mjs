import {assemble} from './control-dataset.mjs'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {generateChains} from './search-chain.mjs'
import {publishChains} from './chain-quality.mjs'
import {collectCode} from './code-controls.mjs'
import {collectPcb} from './pcb-controls.mjs'
import {collectBlender} from './blender-controls.mjs'

export async function generateSources(base,scenes,out,count=12) {
  mkdirSync(out)
  const paths=['search','code','pcb','blender'].map(d=>join(out,d))
  const raw=join(out,'raw')
  generateChains(raw,count)
  publishChains(raw,paths[0])
  collectCode(base,paths[1])
  await collectPcb(base,paths[2])
  await collectBlender(scenes,paths[3])
  return paths
}

if (import.meta.main) {
  const [base,scenes,out,count]=process.argv.slice(2)
  const sources=await generateSources(base,scenes,out,count)
  console.log(assemble(...sources,join(out,'dataset')))
}
