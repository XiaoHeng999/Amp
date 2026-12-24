import {digest} from './read-dataset.mjs'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {openCode} from './code-session.mjs'
import {playCode} from './code-baselines.mjs'
import {loadPackage} from './recovery-quality.mjs'
import {designRepo} from './repo-recovery.mjs'
import {gapControl} from './gap-controls.mjs'
import {requireGap} from './control-gaps.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {writeBatch} from './model-pairs.mjs'

const codes=['LINE_MISMATCH','STALE_REVISION','RESTORE_FIRST']

function patchRetry({initial,step},retry) {
  let edit,files
  playCode({initial,step(request) {
    if (retry&&request.name==='restore_module') {
      const {revision}=request.args
      const patch=args=>step({op:'call',name:'patch_module',args})
      patch({...edit,revision})
      patch({...edit,before:edit.after,after:edit.before})
      const file=edit.file==='config.py'?'policy.py':'config.py'
      const before=files[file].split('\n').find(line=>/^(FACTOR = |    return value,)/.test(line))
      const after=file==='config.py'?'FACTOR = 99':'    return value, value > CAP'
      patch({file,before,after,revision})
    }
    const result=step(request)
    if (request.name==='read_project') files=result.files
    if (request.name==='patch_module') edit=request.args
    return result
  }},retry)
}

export async function codeCase(report,base,seed) {
  const patterns=codes.map(c=>requireGap(report,'code','patch_module',c))
  const root=join(base,'dev')
  const group=loadPackage(root).groups.find(g=>g.entry.domain==='code'&&g.entry.task.id==='repo-'+seed)
  if (!group) throw Error('UNKNOWN_PROJECT')
  const meta={id:'code-gap-'+seed,domain:'code',split:'dev',seed,source:group.entry.task.sourceDigest,
    patterns,gaps:fingerprint(report)}
  const row=await gapControl(meta,()=>openCode(root,group,'dev',{mode:'full'}),patchRetry,codes)
  const expected=designRepo(seed).fixed
  for (const t of [row.trials[0],row.trials[2]])
    assert.equal(t.history.at(-1).response.artifactDigest,digest(JSON.stringify(expected)))
  return row
}

export async function generateCode(report,base,out) {
  const rows=[]
  for (const g of loadPackage(join(base,'dev')).groups)
    if (g.entry.domain==='code'&&g.entry.task.id==='repo-'+g.seed) rows.push(await codeCase(report,base,g.seed))
  if (!rows.length) throw Error('NO_CODE')
  return writeBatch(out,'controls','amp.gap.control.v1',rows,{trials:rows.length*3})
}
if (import.meta.main) {
  const [file,base,out]=process.argv.slice(2)
  console.log(await generateCode(JSON.parse(readFileSync(file)),base,out))
}
