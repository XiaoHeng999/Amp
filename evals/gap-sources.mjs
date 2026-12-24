import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {adapters} from './engineering-recovery.mjs'
import {runSuite,save} from './recovery-suite.mjs'
import {pack} from './recovery-dataset.mjs'
import {repo} from './repo-recovery.mjs'
import {composite} from './blender-composite.mjs'

export async function freshSources(out,first=96009) {
  if (!Number.isSafeInteger(first)||first<0||!Number.isSafeInteger(first+9)) throw Error('INVALID_SEED')
  mkdirSync(out)
  const run=join(out,'fixtures'),scenes=join(out,'scenes')
  const [pcb]=adapters({cli:process.env.AMP_KICAD_CLI,python:process.env.AMP_PCB_PYTHON})
  const {overall}=await runSuite([repo,pcb],run,first,3)
  if (overall.passed!==overall.total) throw Error('FIXTURE_FAILED')
  pack(run,join(out,'dev'))
  mkdirSync(scenes)
  const results=[]
  for (let seed=first;seed<first+3;seed++)
    results.push(await composite(join(scenes,seed+'-direct'),seed,false))
  save(join(scenes,'summary.json'),results)
  const config={version:'amp.gap.sources.v1',first,projects:3,scenes:results.length,overall}
  save(join(out,'sources.json'),config)
  return config
}
if (import.meta.main) console.log(await freshSources(process.argv[2],Number(process.argv[3]??96009)))
