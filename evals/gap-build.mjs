import {mkdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {generateSearch} from './search-gap.mjs'
import {generateCode} from './code-gap.mjs'
import {generatePcb} from './pcb-gap.mjs'
import {generateBlender} from './blender-gap.mjs'
import {readBatch,writeBatch} from './model-pairs.mjs'
import {auditGaps} from './gap-audit.mjs'
import {save} from './recovery-suite.mjs'

export async function buildGaps(report,base,scenes,out,{searchStart=93000,pcbSeed=11,pcbCount=2}={}) {
  mkdirSync(out)
  save(join(out,'gaps.json'),report)
  const jobs={
    search:dir=>generateSearch(report,dir,searchStart),
    code:dir=>generateCode(report,base,dir),
    pcb:dir=>generatePcb(report,base,dir,pcbSeed,pcbCount),
    blender:dir=>generateBlender(report,scenes,dir)
  }
  const rows=[]
  for (const [domain,generate] of Object.entries(jobs)) {
    const dir=join(out,domain)
    await generate(dir)
    const group=readBatch(dir,'controls','amp.gap.control.v1')
    if (group.some(r=>r.domain!==domain||r.split!=='dev')) throw Error('INVALID_PARTITION')
    rows.push(...group)
  }
  const audit=await auditGaps(report,base,rows,scenes)
  writeBatch(join(out,'dataset'),'controls','amp.gap.control.v1',rows,
    {trials:audit.trials,domains:audit.domains,gaps:audit.gaps})
  save(join(out,'audit.json'),audit)
  return audit
}

if (import.meta.main) {
  const [file,base,scenes,out]=process.argv.slice(2)
  console.log(await buildGaps(JSON.parse(readFileSync(file)),base,scenes,out))
}
